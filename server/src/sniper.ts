// The Sniper Board: for real new Solana pools, page CoinGecko trades back to
// the first trade and measure how concentrated the first 60 seconds of buying
// was ("The Sniper Receipt"), then track how the coin did afterwards.
import type { CoinGecko } from './coingecko.ts';
import { arr, num, obj, str } from './coingecko.ts';
import type { Db } from './db.ts';

export const WINDOW_MS = 60_000;
/** The speed window: buys landing within 2 s of the first trade. */
export const FAST_WINDOW_MS = 2_000;
export const MAX_TRADE_PAGES = 6; // 6 x 300 = 1,800 trades
export const MIN_POOL_AGE_MS = 90_000; // the first minute must be over
export const MAX_ANALYZE_PER_CYCLE = 15;
export const NEW_POOL_PAGES = 10;
/**
 * Only pools this young are analyzed. Older pools usually have more trades
 * than MAX_TRADE_PAGES can page through, so their launch minute can't be
 * rebuilt. (Measured live 2026-12-14: trending pools 1 to 300+ days old never
 * reached their first trade in 6 pages.)
 */
export const MAX_POOL_AGE_MS = 6 * 60 * 60 * 1000;

export interface Trade {
  ts: number;
  blockNumber: number;
  kind: 'buy' | 'sell' | 'other';
  wallet: string | null;
  volumeUsd: number | null;
  tokenPriceUsd: number | null;
  anomalous: boolean;
}

export function parseTrade(t: unknown): Trade | null {
  const a = obj(obj(t).attributes);
  const ts = Date.parse(String(a.block_timestamp ?? ''));
  if (!Number.isFinite(ts)) return null;
  const kind = a.kind === 'buy' ? 'buy' : a.kind === 'sell' ? 'sell' : 'other';
  return {
    ts,
    blockNumber: num(a.block_number) ?? 0,
    kind,
    wallet: str(a.tx_from_address),
    volumeUsd: num(a.volume_in_usd),
    // On a buy the base token is the "to" side; on a sell it is the "from" side.
    tokenPriceUsd: kind === 'buy' ? num(a.price_to_in_usd) : kind === 'sell' ? num(a.price_from_in_usd) : null,
    anomalous: a.is_anomalous === true,
  };
}

export interface TopBuyer {
  wallet: string;
  buys: number;
  volumeUsd: number;
  sharePct: number;
}

/** Buys in a slice of the first minute, and their share of first-minute buy volume. */
export interface Slice {
  buys: number;
  uniqueBuyers: number;
  volumeUsd: number;
  sharePct: number | null;
}

export interface Receipt {
  firstTradeAt: number | null;
  /** Block of the first trade (null if CoinGecko gave no block number). */
  firstBlock: number | null;
  /** Buys in the same block as the first trade: bundled snipes land here. */
  firstBlockBuys: Slice | null;
  /** Buys within 2 s of the first trade: the speed advantage. */
  first2sBuys: Slice | null;
  first60sBuys: number;
  first60sUniqueBuyers: number;
  first60sVolumeUsd: number;
  top1SharePct: number | null;
  top3SharePct: number | null;
  top5SharePct: number | null;
  top10SharePct: number | null;
  topBuyers: TopBuyer[];
  initialPriceUsd: number | null;
  reachedFirstTrade: boolean;
  tradesSeen: number;
  anomalousExcluded: number;
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Pure: the Sniper Receipt from a pool's trades (any order).
 * Anomalous trades are excluded. The window is [first trade, first trade + 60 s].
 */
export function computeReceipt(trades: Trade[], poolCreatedAt: number | null, cursorExhausted: boolean): Receipt {
  const clean = trades.filter((t) => !t.anomalous).sort((a, b) => a.ts - b.ts || a.blockNumber - b.blockNumber);
  const anomalousExcluded = trades.length - clean.length;
  const oldestSeen = trades.reduce((m, t) => Math.min(m, t.ts), Infinity);
  const reachedFirstTrade =
    cursorExhausted || (poolCreatedAt !== null && Number.isFinite(oldestSeen) && oldestSeen <= poolCreatedAt + WINDOW_MS);

  const first = clean[0];
  const empty: Receipt = {
    firstTradeAt: null,
    firstBlock: null,
    firstBlockBuys: null,
    first2sBuys: null,
    first60sBuys: 0,
    first60sUniqueBuyers: 0,
    first60sVolumeUsd: 0,
    top1SharePct: null,
    top3SharePct: null,
    top5SharePct: null,
    top10SharePct: null,
    topBuyers: [],
    initialPriceUsd: null,
    reachedFirstTrade,
    tradesSeen: trades.length,
    anomalousExcluded,
  };
  if (!first) return empty;

  const end = first.ts + WINDOW_MS;
  const buys = clean.filter((t) => t.kind === 'buy' && t.ts <= end);
  const byWallet = new Map<string, { buys: number; volumeUsd: number }>();
  let total = 0;
  for (const b of buys) {
    const key = b.wallet ?? 'unknown';
    const v = b.volumeUsd ?? 0;
    const e = byWallet.get(key) ?? { buys: 0, volumeUsd: 0 };
    e.buys += 1;
    e.volumeUsd += v;
    byWallet.set(key, e);
    total += v;
  }
  const ranked = [...byWallet.entries()]
    .map(([wallet, e]) => ({ wallet, ...e }))
    .sort((a, b) => b.volumeUsd - a.volumeUsd || b.buys - a.buys || a.wallet.localeCompare(b.wallet));
  const share = (k: number) => (total > 0 ? round((ranked.slice(0, k).reduce((s, r) => s + r.volumeUsd, 0) / total) * 100, 2) : null);
  const firstPriced = clean.find((t) => t.tokenPriceUsd !== null);
  const slice = (pick: (t: Trade) => boolean): Slice => {
    const sel = buys.filter(pick);
    const vol = sel.reduce((sum, t) => sum + (t.volumeUsd ?? 0), 0);
    return {
      buys: sel.length,
      uniqueBuyers: new Set(sel.map((t) => t.wallet ?? 'unknown')).size,
      volumeUsd: round(vol, 2),
      sharePct: total > 0 ? round((vol / total) * 100, 2) : null,
    };
  };
  const hasBlock = first.blockNumber > 0;

  return {
    ...empty,
    firstTradeAt: first.ts,
    firstBlock: hasBlock ? first.blockNumber : null,
    firstBlockBuys: hasBlock ? slice((t) => t.blockNumber === first.blockNumber) : null,
    first2sBuys: slice((t) => t.ts <= first.ts + FAST_WINDOW_MS),
    first60sBuys: buys.length,
    first60sUniqueBuyers: byWallet.size,
    first60sVolumeUsd: round(total, 2),
    top1SharePct: share(1),
    top3SharePct: share(3),
    top5SharePct: share(5),
    top10SharePct: share(10),
    topBuyers: ranked.slice(0, 10).map((r) => ({
      wallet: r.wallet,
      buys: r.buys,
      volumeUsd: round(r.volumeUsd, 2),
      sharePct: total > 0 ? round((r.volumeUsd / total) * 100, 2) : 0,
    })),
    initialPriceUsd: firstPriced?.tokenPriceUsd ?? null,
  };
}

/** Pages a pool's trades newest-first back toward the first trade. */
export async function fetchTradesToFirst(
  cg: CoinGecko,
  pool: string,
  poolCreatedAt: number | null,
  maxPages = MAX_TRADE_PAGES,
): Promise<{ trades: Trade[]; exhausted: boolean; pages: number }> {
  const trades: Trade[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let exhausted = false;
  while (pages < maxPages) {
    const q: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const res = await cg.get(`/onchain/networks/solana/pools/${pool}/trades${q}`, 60_000);
    pages++;
    const body = obj(res.data);
    for (const t of arr(body.data)) {
      const p = parseTrade(t);
      if (p) trades.push(p);
    }
    cursor = str(obj(body.meta).next_cursor);
    if (!cursor) {
      exhausted = true;
      break;
    }
    const oldest = trades.reduce((m, t) => Math.min(m, t.ts), Infinity);
    if (poolCreatedAt !== null && oldest <= poolCreatedAt) break; // reached the start
  }
  return { trades, exhausted, pages };
}

// ------------------------------------------------------------------ candidates

export interface Candidate {
  pool: string;
  baseToken: string | null;
  name: string | null;
  symbol: string | null;
  dex: string | null;
  createdAt: number | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  buysH1: number | null;
}

export function parseCandidate(p: unknown, included: Map<string, unknown>): Candidate | null {
  const a = obj(obj(p).attributes);
  const rel = obj(obj(p).relationships);
  const pool = str(a.address);
  if (!pool) return null;
  const baseId = str(obj(obj(rel.base_token).data).id);
  const base = baseId ? obj(obj(included.get(baseId)).attributes) : {};
  const created = Date.parse(String(a.pool_created_at ?? ''));
  return {
    pool,
    baseToken: baseId?.replace(/^solana_/, '') ?? null,
    name: str(a.name),
    symbol: str(base.symbol),
    dex: str(obj(obj(rel.dex).data).id),
    createdAt: Number.isFinite(created) ? created : null,
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(obj(a.volume_usd).h24),
    buysH1: num(obj(obj(a.transactions).h1).buys),
  };
}

/** Real activity bar for sampling; keeps the board on launches people actually traded. */
export function isActive(c: Candidate): boolean {
  return (c.reserveUsd ?? 0) >= 5_000 || (c.volume24hUsd ?? 0) >= 2_000 || (c.buysH1 ?? 0) >= 20;
}

export function selectCandidates(cands: Candidate[], alreadyAnalyzed: Set<string>, now: number, limit = MAX_ANALYZE_PER_CYCLE): Candidate[] {
  const seen = new Set<string>();
  return cands
    .filter((c) => {
      if (seen.has(c.pool) || alreadyAnalyzed.has(c.pool)) return false;
      seen.add(c.pool);
      if (c.createdAt === null) return false;
      const age = now - c.createdAt;
      return age >= MIN_POOL_AGE_MS && age <= MAX_POOL_AGE_MS && isActive(c);
    })
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, limit);
}

// ------------------------------------------------------------------ the poller

export interface SniperDeps {
  db: Db;
  cg: CoinGecko;
  now?: () => number;
  log?: (msg: string) => void;
}

export async function collectCandidates(cg: CoinGecko, pages = NEW_POOL_PAGES): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const sources = [
    ...Array.from({ length: pages }, (_, i) => `/onchain/networks/solana/new_pools?include=base_token,quote_token,dex&page=${i + 1}`),
    '/onchain/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1',
  ];
  for (const path of sources) {
    const res = await cg.get(path, 60_000);
    const body = obj(res.data);
    const included = new Map<string, unknown>(arr(body.included).map((x) => [String(obj(x).id), x]));
    for (const p of arr(body.data)) {
      const c = parseCandidate(p, included);
      if (c) out.push(c);
    }
  }
  return out;
}

async function graduation(cg: CoinGecko, token: string | null) {
  if (!token) return { graduated: null as number | null, completedAt: null as number | null, holders: null as number | null, migratedTo: null as string | null };
  const res = await cg.get(`/onchain/networks/solana/tokens/${token}/info`, 10 * 60_000, { allow404: true });
  const a = obj(obj(obj(res.data).data).attributes);
  const lp = obj(a.launchpad_details);
  const completedAt = Date.parse(String(lp.completed_at ?? ''));
  return {
    graduated: lp.completed === true ? 1 : lp.completed === false ? 0 : null,
    completedAt: Number.isFinite(completedAt) ? completedAt : null,
    holders: num(obj(a.holders).count),
    migratedTo: str(lp.migrated_destination_pool_address),
  };
}

/**
 * What may be stored and shown. If paging never reached the pool's first
 * trade, the "first 60 seconds" would really be some later minute, so every
 * first-60s figure is withheld (null) rather than shown under a false label.
 */
export function storableReceipt(r: Receipt): Receipt {
  if (r.reachedFirstTrade) return r;
  return {
    ...r,
    firstTradeAt: null,
    firstBlock: null,
    firstBlockBuys: null,
    first2sBuys: null,
    first60sBuys: 0,
    first60sUniqueBuyers: 0,
    first60sVolumeUsd: 0,
    top1SharePct: null,
    top3SharePct: null,
    top5SharePct: null,
    top10SharePct: null,
    topBuyers: [],
    initialPriceUsd: null,
  };
}

export async function analyzePool(deps: SniperDeps, c: Candidate): Promise<Receipt> {
  const now = deps.now ?? Date.now;
  const g = await graduation(deps.cg, c.baseToken);
  // A graduate's destination pool starts with the migration itself (a huge
  // liquidity "buy" by the migrator). Its first minute is not a launch, so it
  // is recorded as a migration pool with no first-60s numbers.
  const poolKind = g.migratedTo !== null && g.migratedTo === c.pool ? 'migration' : 'launch';
  let r: Receipt;
  if (poolKind === 'launch') {
    const { trades, exhausted } = await fetchTradesToFirst(deps.cg, c.pool, c.createdAt);
    r = storableReceipt(computeReceipt(trades, c.createdAt, exhausted));
  } else {
    r = storableReceipt(computeReceipt([], c.createdAt, false));
  }
  deps.db
    .prepare(
      `INSERT INTO sniper_pools (pool_address, base_token_address, name, symbol, dex_id, pool_created_at, graduated,
         graduation_completed_at, initial_price_usd, reserve_usd, volume_24h_usd, holders_count, first_60s_buys,
         first_60s_unique_buyers, first_60s_volume_usd, top1_share_pct, top3_share_pct, top5_share_pct, top10_share_pct,
         reached_first_trade, top_buyers_json, analyzed_at, pool_kind, first_block, first_block_buys,
         first_block_unique_buyers, first_block_volume_usd, first_block_share_pct, first_2s_buys, first_2s_unique_buyers,
         first_2s_volume_usd, first_2s_share_pct)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(pool_address) DO UPDATE SET
         graduated = excluded.graduated, graduation_completed_at = excluded.graduation_completed_at,
         initial_price_usd = excluded.initial_price_usd, first_60s_buys = excluded.first_60s_buys,
         first_60s_unique_buyers = excluded.first_60s_unique_buyers, first_60s_volume_usd = excluded.first_60s_volume_usd,
         top1_share_pct = excluded.top1_share_pct, top3_share_pct = excluded.top3_share_pct,
         top5_share_pct = excluded.top5_share_pct, top10_share_pct = excluded.top10_share_pct,
         reached_first_trade = excluded.reached_first_trade, top_buyers_json = excluded.top_buyers_json,
         analyzed_at = excluded.analyzed_at, holders_count = excluded.holders_count, pool_kind = excluded.pool_kind,
         first_block = excluded.first_block, first_block_buys = excluded.first_block_buys,
         first_block_unique_buyers = excluded.first_block_unique_buyers, first_block_volume_usd = excluded.first_block_volume_usd,
         first_block_share_pct = excluded.first_block_share_pct, first_2s_buys = excluded.first_2s_buys,
         first_2s_unique_buyers = excluded.first_2s_unique_buyers, first_2s_volume_usd = excluded.first_2s_volume_usd,
         first_2s_share_pct = excluded.first_2s_share_pct`,
    )
    .run(
      c.pool, c.baseToken, c.name, c.symbol, c.dex, c.createdAt, g.graduated, g.completedAt, r.initialPriceUsd,
      c.reserveUsd, c.volume24hUsd, g.holders, r.first60sBuys, r.first60sUniqueBuyers, r.first60sVolumeUsd,
      r.top1SharePct, r.top3SharePct, r.top5SharePct, r.top10SharePct, r.reachedFirstTrade ? 1 : 0,
      JSON.stringify(r.topBuyers), now(), poolKind, r.firstBlock,
      r.firstBlockBuys?.buys ?? null, r.firstBlockBuys?.uniqueBuyers ?? null, r.firstBlockBuys?.volumeUsd ?? null,
      r.firstBlockBuys?.sharePct ?? null, r.first2sBuys?.buys ?? null, r.first2sBuys?.uniqueBuyers ?? null,
      r.first2sBuys?.volumeUsd ?? null, r.first2sBuys?.sharePct ?? null,
    );
  return r;
}

/** Refreshes price, 24h change, liquidity and volume for stored pools (30 per call). */
export async function refreshPrices(deps: SniperDeps, max = 60): Promise<number> {
  const now = deps.now ?? Date.now;
  const rows = deps.db
    .prepare('SELECT pool_address FROM sniper_pools ORDER BY COALESCE(price_updated_at, 0) ASC LIMIT ?')
    .all(max) as Array<{ pool_address: string }>;
  const update = deps.db.prepare(
    `UPDATE sniper_pools SET current_price_usd = ?, price_change_24h_pct = ?, reserve_usd = ?, volume_24h_usd = ?, price_updated_at = ?
     WHERE pool_address = ?`,
  );
  let n = 0;
  for (let i = 0; i < rows.length; i += 30) {
    const batch = rows.slice(i, i + 30).map((r) => r.pool_address);
    const res = await deps.cg.get(`/onchain/networks/solana/pools/multi/${batch.join(',')}`, 5 * 60_000);
    for (const p of arr(obj(res.data).data)) {
      const a = obj(obj(p).attributes);
      const addr = str(a.address);
      if (!addr) continue;
      update.run(num(a.base_token_price_usd), num(obj(a.price_change_percentage).h24), num(a.reserve_in_usd), num(obj(a.volume_usd).h24), now(), addr);
      n++;
    }
  }
  return n;
}

export async function runSniperCycle(deps: SniperDeps, opts: { limit?: number; pages?: number } = {}) {
  const now = deps.now ?? Date.now;
  const analyzed = new Set(
    (deps.db.prepare('SELECT pool_address FROM sniper_pools').all() as Array<{ pool_address: string }>).map((r) => r.pool_address),
  );
  const cands = await collectCandidates(deps.cg, opts.pages ?? NEW_POOL_PAGES);
  const picked = selectCandidates(cands, analyzed, now(), opts.limit ?? MAX_ANALYZE_PER_CYCLE);
  let ok = 0;
  for (const c of picked) {
    try {
      await analyzePool(deps, c);
      ok++;
    } catch (e) {
      deps.log?.(`sniper: skipped ${c.pool}: ${e instanceof Error ? e.message : 'error'}`);
    }
  }
  let refreshed = 0;
  try {
    refreshed = await refreshPrices(deps);
  } catch (e) {
    deps.log?.(`sniper: price refresh failed: ${e instanceof Error ? e.message : 'error'}`);
  }
  return { candidates: cands.length, picked: picked.length, analyzed: ok, refreshed, at: now() };
}

// ------------------------------------------------------------------ read side

export interface ReceiptRow {
  pool: string;
  poolKind: 'launch' | 'migration';
  baseToken: string | null;
  name: string | null;
  symbol: string | null;
  dex: string | null;
  poolCreatedAt: number | null;
  graduated: boolean | null;
  graduationCompletedAt: number | null;
  first60s: {
    buys: number | null;
    uniqueBuyers: number | null;
    volumeUsd: number | null;
    top1SharePct: number | null;
    top3SharePct: number | null;
    top5SharePct: number | null;
    top10SharePct: number | null;
  };
  /** Same-block-as-first-trade buys (null if not reached or no block number). */
  firstBlock: (Slice & { block: number }) | null;
  /** Buys within 2 s of the first trade (null if not reached). */
  first2s: Slice | null;
  reachedFirstTrade: boolean;
  initialPriceUsd: number | null;
  currentPriceUsd: number | null;
  changeSinceFirstTradePct: number | null;
  priceChange24hPct: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  holders: number | null;
  analyzedAt: number | null;
  priceUpdatedAt: number | null;
  topBuyers?: TopBuyer[];
}

type Row = Record<string, number | string | null>;

export function rowToReceipt(r: Row, withBuyers = false): ReceiptRow {
  const n = (k: string) => (r[k] === null || r[k] === undefined ? null : Number(r[k]));
  const s = (k: string) => (r[k] === null || r[k] === undefined ? null : String(r[k]));
  const initial = n('initial_price_usd');
  const current = n('current_price_usd');
  const reached = r.reached_first_trade === 1;
  const sliceOf = (p: string): Slice | null => {
    const buys = n(p + '_buys');
    if (!reached || buys === null) return null;
    return {
      buys,
      uniqueBuyers: n(p + '_unique_buyers') ?? 0,
      volumeUsd: n(p + '_volume_usd') ?? 0,
      sharePct: n(p + '_share_pct'),
    };
  };
  const fb = sliceOf('first_block');
  const block = n('first_block');
  const out: ReceiptRow = {
    pool: String(r.pool_address),
    poolKind: r.pool_kind === 'migration' ? 'migration' : 'launch',
    baseToken: s('base_token_address'),
    name: s('name'),
    symbol: s('symbol'),
    dex: s('dex_id'),
    poolCreatedAt: n('pool_created_at'),
    graduated: r.graduated === null ? null : r.graduated === 1,
    graduationCompletedAt: n('graduation_completed_at'),
    first60s: {
      buys: r.reached_first_trade === 1 ? n('first_60s_buys') : null,
      uniqueBuyers: r.reached_first_trade === 1 ? n('first_60s_unique_buyers') : null,
      volumeUsd: r.reached_first_trade === 1 ? n('first_60s_volume_usd') : null,
      top1SharePct: n('top1_share_pct'),
      top3SharePct: n('top3_share_pct'),
      top5SharePct: n('top5_share_pct'),
      top10SharePct: n('top10_share_pct'),
    },
    firstBlock: fb && block !== null ? { block, ...fb } : null,
    first2s: sliceOf('first_2s'),
    reachedFirstTrade: reached,
    initialPriceUsd: initial,
    currentPriceUsd: current,
    changeSinceFirstTradePct: initial && current !== null ? Math.round((current / initial - 1) * 10_000) / 100 : null,
    priceChange24hPct: n('price_change_24h_pct'),
    liquidityUsd: n('reserve_usd'),
    volume24hUsd: n('volume_24h_usd'),
    holders: n('holders_count'),
    analyzedAt: n('analyzed_at'),
    priceUpdatedAt: n('price_updated_at'),
  };
  if (withBuyers) out.topBuyers = JSON.parse(String(r.top_buyers_json ?? '[]')) as TopBuyer[];
  return out;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : Math.round((((s[m - 1] as number) + (s[m] as number)) / 2) * 100) / 100;
}

export function boardSummary(rows: ReceiptRow[]) {
  // Only launch pools whose first trade was truly reached count toward the headline number.
  const complete = rows.filter((r) => r.poolKind === 'launch' && r.reachedFirstTrade && (r.first60s.buys ?? 0) > 0);
  return {
    analyzed: rows.length,
    completeReceipts: complete.length,
    medianTop3SharePct: median(complete.map((r) => r.first60s.top3SharePct).filter((x): x is number => x !== null)),
    medianTop1SharePct: median(complete.map((r) => r.first60s.top1SharePct).filter((x): x is number => x !== null)),
    medianFirstBlockSharePct: median(complete.map((r) => r.firstBlock?.sharePct ?? null).filter((x): x is number => x !== null)),
    medianFirst2sSharePct: median(complete.map((r) => r.first2s?.sharePct ?? null).filter((x): x is number => x !== null)),
  };
}

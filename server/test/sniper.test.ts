import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate, openDb } from '../src/db.ts';
import { makeCoinGecko } from '../src/coingecko.ts';
import type { Trade } from '../src/sniper.ts';
import {
  boardSummary,
  computeReceipt,
  fetchTradesToFirst,
  storableReceipt,
  isActive,
  median,
  parseTrade,
  rowToReceipt,
  runSniperCycle,
  selectCandidates,
} from '../src/sniper.ts';
import { clock, fakeFetch, memDb, testConfig } from './helpers.ts';

const T0 = Date.parse('2026-12-13T10:00:00Z');
const buy = (s: number, wallet: string, usd: number, extra: Partial<Trade> = {}): Trade => ({
  ts: T0 + s * 1000,
  blockNumber: s,
  kind: 'buy',
  wallet,
  volumeUsd: usd,
  tokenPriceUsd: 0.001,
  anomalous: false,
  ...extra,
});

test('first-60s window, anomalous exclusion and top-k concentration', () => {
  const trades: Trade[] = [
    buy(0, 'A', 500, { tokenPriceUsd: 0.0001 }),
    buy(1, 'A', 300),
    buy(2, 'B', 100),
    buy(3, 'C', 50),
    buy(4, 'D', 30),
    buy(5, 'E', 20),
    { ...buy(6, 'F', 10_000), anomalous: true }, // excluded
    { ...buy(10, 'G', 999), kind: 'sell' }, // sells don't count
    buy(60, 'H', 0), // exactly at +60s: inside
    buy(61, 'Z', 10_000), // outside the window
  ];
  const r = computeReceipt(trades, T0, true);
  assert.equal(r.firstTradeAt, T0);
  assert.equal(r.first60sBuys, 7);
  assert.equal(r.first60sUniqueBuyers, 6);
  assert.equal(r.first60sVolumeUsd, 1000);
  assert.equal(r.top1SharePct, 80);
  assert.equal(r.top3SharePct, 95);
  assert.equal(r.top5SharePct, 100);
  assert.equal(r.top10SharePct, 100);
  assert.equal(r.anomalousExcluded, 1);
  assert.equal(r.initialPriceUsd, 0.0001);
  assert.deepEqual(r.topBuyers[0], { wallet: 'A', buys: 2, volumeUsd: 800, sharePct: 80 });
  assert.equal(r.topBuyers.length, 6);
  assert.equal(r.reachedFirstTrade, true);
});

test('order of input does not matter and first trade can be anomalous', () => {
  const t = [buy(30, 'B', 10), { ...buy(0, 'X', 1e6), anomalous: true }, buy(5, 'A', 30)];
  const r = computeReceipt(t, T0, true);
  assert.equal(r.firstTradeAt, T0 + 5000); // first non-anomalous trade
  assert.equal(r.top1SharePct, 75);
});

test('reached_first_trade: true if cursor exhausted or oldest trade is within 60s of creation', () => {
  const t = [buy(100, 'A', 1)];
  assert.equal(computeReceipt(t, T0, true).reachedFirstTrade, true);
  assert.equal(computeReceipt(t, T0 + 50_000, false).reachedFirstTrade, true);
  assert.equal(computeReceipt(t, T0, false).reachedFirstTrade, false);
  assert.equal(computeReceipt(t, null, false).reachedFirstTrade, false);
});

test('a receipt that never reached the first trade withholds every first-60s figure', () => {
  const r = computeReceipt([buy(100, 'A', 90), buy(101, 'B', 10)], T0, false);
  assert.equal(r.reachedFirstTrade, false);
  assert.equal(r.top1SharePct, 90); // computed over a later minute...
  const s = storableReceipt(r);
  assert.deepEqual([s.top1SharePct, s.top3SharePct, s.firstTradeAt, s.initialPriceUsd, s.topBuyers.length], [null, null, null, null, 0]);
  assert.equal(s.reachedFirstTrade, false); // ...so nothing is stored under the "first 60s" label
  const ok = computeReceipt([buy(0, 'A', 90)], T0, true);
  assert.equal(storableReceipt(ok), ok);
  const row = rowToReceipt({ pool_address: 'p', reached_first_trade: 0, first_60s_buys: 0, graduated: null });
  assert.equal(row.first60s.buys, null);
});

test('no trades or zero volume gives honest nulls, not zeros', () => {
  const r = computeReceipt([], T0, true);
  assert.equal(r.top3SharePct, null);
  assert.equal(r.firstTradeAt, null);
  const z = computeReceipt([buy(0, 'A', 0)], T0, true);
  assert.equal(z.top1SharePct, null);
  assert.equal(z.first60sBuys, 1);
});

test('parseTrade reads CoinGecko fields and token price by side', () => {
  const p = parseTrade({
    attributes: {
      block_number: 5,
      block_timestamp: '2026-12-13T10:00:00Z',
      kind: 'sell',
      tx_from_address: 'W',
      volume_in_usd: '12.5',
      price_from_in_usd: '0.02',
      price_to_in_usd: '130',
      is_anomalous: false,
    },
  });
  assert.deepEqual(p, { ts: T0, blockNumber: 5, kind: 'sell', wallet: 'W', volumeUsd: 12.5, tokenPriceUsd: 0.02, anomalous: false });
  assert.equal(parseTrade({ attributes: { block_timestamp: 'nope' } }), null);
});

const rawTrade = (s: number, wallet: string, usd: number) => ({
  attributes: { block_number: s, block_timestamp: new Date(T0 + s * 1000).toISOString(), kind: 'buy', tx_from_address: wallet, volume_in_usd: String(usd), price_to_in_usd: '0.001', is_anomalous: false },
});

test('cursor paging walks back to the first trade and stops when exhausted', async () => {
  const pages: Record<string, { data: unknown[]; meta: { next_cursor: string | null } }> = {
    '': { data: [rawTrade(200, 'C', 1), rawTrade(150, 'C', 1)], meta: { next_cursor: 'p2' } },
    p2: { data: [rawTrade(100, 'B', 1), rawTrade(50, 'B', 1)], meta: { next_cursor: 'p3' } },
    p3: { data: [rawTrade(1, 'A', 1)], meta: { next_cursor: null } },
  };
  const f = fakeFetch((url) => {
    const cur = new URL(url).searchParams.get('cursor') ?? '';
    return { body: pages[cur] };
  });
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn });
  const r = await fetchTradesToFirst(cg, 'POOL', null);
  assert.equal(r.pages, 3);
  assert.equal(r.exhausted, true);
  assert.equal(r.trades.length, 5);
  assert.match(f.calls[1]?.url ?? '', /trades\?cursor=p2$/);

  // Page cap: stop after maxPages without claiming exhaustion.
  const capped = await fetchTradesToFirst(makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn }), 'POOL', null, 2);
  assert.equal(capped.pages, 2);
  assert.equal(capped.exhausted, false);
});

test('candidate filter: activity bar, age >= 90s, not already analyzed, max per cycle', () => {
  const now = T0 + 10 * 60_000;
  const c = (pool: string, over: object) => ({ pool, baseToken: null, name: null, symbol: null, dex: 'pump-fun', createdAt: T0, reserveUsd: 0, volume24hUsd: 0, buysH1: 0, ...over });
  const cands = [
    c('quiet', {}),
    c('liquid', { reserveUsd: 5000 }),
    c('busy', { buysH1: 20, volume24hUsd: 10 }),
    c('volume', { volume24hUsd: 2000 }),
    c('tooNew', { volume24hUsd: 9e9, createdAt: now - 30_000 }),
    c('done', { volume24hUsd: 9e9 }),
    c('tooOld', { volume24hUsd: 9e9, createdAt: now - 6 * 3_600_000 - 1 }),
  ];
  assert.equal(isActive(cands[0] as never), false);
  const picked = selectCandidates(cands as never, new Set(['done']), now, 10).map((x) => x.pool);
  assert.deepEqual(picked, ['volume', 'busy', 'liquid']);
  assert.equal(selectCandidates(cands as never, new Set(), now, 1).length, 1);
});

test('median and board summary only count complete receipts', () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  const row = (pool: string, top3: number, reached: number, buys = 5, fb: number | null = null, f2: number | null = null) =>
    rowToReceipt({
      pool_address: pool,
      top3_share_pct: top3,
      top1_share_pct: top3 / 2,
      reached_first_trade: reached,
      first_60s_buys: buys,
      graduated: null,
      first_block: fb === null ? null : 1000,
      first_block_buys: fb === null ? null : 1,
      first_block_unique_buyers: fb === null ? null : 1,
      first_block_volume_usd: fb === null ? null : 1,
      first_block_share_pct: fb,
      first_2s_buys: f2 === null ? null : 1,
      first_2s_unique_buyers: f2 === null ? null : 1,
      first_2s_volume_usd: f2 === null ? null : 1,
      first_2s_share_pct: f2,
    });
  const s = boardSummary([row('a', 90, 1, 5, 40, 60), row('b', 50, 1, 5, 10, 20), row('c', 10, 0, 5, 99, 99), row('d', 99, 1, 0, 99, 99)]);
  // Only 'a' and 'b' are complete launch receipts; 'c' never reached its first trade, 'd' had no buys.
  assert.deepEqual(s, {
    analyzed: 4,
    completeReceipts: 2,
    medianTop3SharePct: 70,
    medianTop1SharePct: 35,
    medianFirstBlockSharePct: 25,
    medianFirst2sSharePct: 40,
  });
  // A receipt with no block number contributes nothing to the block median.
  const noBlock = boardSummary([row('a', 90, 1, 5, null, 60)]);
  assert.equal(noBlock.medianFirstBlockSharePct, null);
  assert.equal(noBlock.medianFirst2sSharePct, 60);
});

test('launch-block and first-2s slices: block-0 buys, 2s cutoff, shares of first-minute volume', () => {
  const trades: Trade[] = [
    buy(0, 'DEV', 100, { blockNumber: 500 }), // creation block
    buy(0.3, 'BOT1', 200, { blockNumber: 500 }), // same block: bundled
    buy(0.4, 'BOT2', 200, { blockNumber: 500 }),
    { ...buy(0.5, 'SELLER', 999, { blockNumber: 500 }), kind: 'sell' }, // sells never count
    { ...buy(0.6, 'X', 9999, { blockNumber: 500 }), anomalous: true }, // anomalous never counts
    buy(1.5, 'BOT3', 100, { blockNumber: 503 }), // within 2 s, later block
    buy(2, 'BOT4', 100, { blockNumber: 504 }), // exactly 2 s: inside
    buy(2.5, 'HUMAN', 100, { blockNumber: 506 }), // after 2 s
    buy(40, 'HUMAN2', 200, { blockNumber: 600 }),
  ];
  const r = computeReceipt(trades, T0, true);
  assert.equal(r.first60sVolumeUsd, 1000);
  assert.equal(r.firstBlock, 500);
  assert.deepEqual(r.firstBlockBuys, { buys: 3, uniqueBuyers: 3, volumeUsd: 500, sharePct: 50 });
  assert.deepEqual(r.first2sBuys, { buys: 5, uniqueBuyers: 5, volumeUsd: 700, sharePct: 70 });
});

test('missing block number gives a null launch-block slice, but first-2s still computes', () => {
  const r = computeReceipt([buy(0, 'A', 50, { blockNumber: 0 }), buy(1, 'B', 50, { blockNumber: 0 })], T0, true);
  assert.equal(r.firstBlock, null);
  assert.equal(r.firstBlockBuys, null);
  assert.deepEqual(r.first2sBuys, { buys: 2, uniqueBuyers: 2, volumeUsd: 100, sharePct: 100 });
});

test('zero first-minute volume: slices count buys but share is null, not 0 or NaN', () => {
  const r = computeReceipt([buy(0, 'A', 0, { blockNumber: 7 })], T0, true);
  assert.deepEqual(r.firstBlockBuys, { buys: 1, uniqueBuyers: 1, volumeUsd: 0, sharePct: null });
  assert.equal(r.first2sBuys?.sharePct, null);
});

test('slices are withheld (null) when the first trade was not reached, in storage and in rows', () => {
  const r = storableReceipt(computeReceipt([buy(100, 'A', 90, { blockNumber: 9 })], T0, false));
  assert.deepEqual([r.firstBlock, r.firstBlockBuys, r.first2sBuys], [null, null, null]);
  const row = rowToReceipt({ pool_address: 'p', reached_first_trade: 0, first_block: 9, first_block_buys: 1, first_2s_buys: 1, graduated: null });
  assert.deepEqual([row.firstBlock, row.first2s], [null, null]);
});

test('rowToReceipt computes change since first trade honestly', () => {
  const r = rowToReceipt({ pool_address: 'p', initial_price_usd: 0.001, current_price_usd: 0.0005, graduated: 1, top_buyers_json: '[]' }, true);
  assert.equal(r.changeSinceFirstTradePct, -50);
  assert.equal(r.graduated, true);
  assert.deepEqual(r.topBuyers, []);
  assert.equal(rowToReceipt({ pool_address: 'p', initial_price_usd: null, current_price_usd: 1, graduated: null }).changeSinceFirstTradePct, null);
});

test('a full cycle stores receipts and refreshes prices from CoinGecko-shaped data', async () => {
  const c = clock(T0 + 30 * 60_000);
  const POOL = 'Pool1111111111111111111111111111111111111111';
  const f = fakeFetch((url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/new_pools') && u.searchParams.get('page') === '1') {
      return {
        body: {
          data: [
            {
              attributes: { address: POOL, name: 'TEST / SOL', pool_created_at: new Date(T0).toISOString(), reserve_in_usd: '9000', volume_usd: { h24: '50000' }, transactions: { h1: { buys: 99 } } },
              relationships: { base_token: { data: { id: 'solana_TokenAAA' } }, dex: { data: { id: 'pump-fun' } } },
            },
          ],
          included: [{ id: 'solana_TokenAAA', attributes: { symbol: 'TEST' } }],
        },
      };
    }
    if (u.pathname.endsWith('/new_pools') || u.pathname.endsWith('/trending_pools')) return { body: { data: [] } };
    if (u.pathname.endsWith(`/pools/${POOL}/trades`)) return { body: { data: [rawTrade(0, 'A', 90), rawTrade(5, 'B', 10)], meta: { next_cursor: null } } };
    if (u.pathname.endsWith('/tokens/TokenAAA/info')) return { body: { data: { attributes: { holders: { count: 321 }, launchpad_details: { completed: true, completed_at: new Date(T0).toISOString() } } } } };
    if (u.pathname.includes('/pools/multi/')) return { body: { data: [{ attributes: { address: POOL, base_token_price_usd: '0.0005', price_change_percentage: { h24: '-50' }, reserve_in_usd: '8000', volume_usd: { h24: '60000' } } }] } };
    return { status: 404 };
  });
  const db = memDb();
  const cg = makeCoinGecko({ db, config: testConfig().coingecko, fetchImpl: f.fn, now: c.now });
  const r = await runSniperCycle({ db, cg, now: c.now });
  assert.deepEqual({ picked: r.picked, analyzed: r.analyzed, refreshed: r.refreshed }, { picked: 1, analyzed: 1, refreshed: 1 });
  const row = rowToReceipt(db.prepare('SELECT * FROM sniper_pools').get() as never, true);
  assert.equal(row.first60s.top1SharePct, 90);
  assert.equal(row.graduated, true);
  assert.equal(row.holders, 321);
  assert.equal(row.currentPriceUsd, 0.0005);
  assert.equal(row.changeSinceFirstTradePct, -50);
  assert.equal(row.symbol, 'TEST');
  assert.equal(row.poolKind, 'launch');
  // rawTrade's first trade has block_number 0 (unknown), so no launch-block slice; the 2 s slice survives storage.
  assert.equal(row.firstBlock, null);
  assert.deepEqual(row.first2s, { buys: 1, uniqueBuyers: 1, volumeUsd: 90, sharePct: 90 });
  // A second cycle doesn't re-analyze the same pool.
  const again = await runSniperCycle({ db, cg, now: c.now });
  assert.equal(again.picked, 0);
});

test('a graduate\'s migration pool gets no first-60s numbers and stays off the board', async () => {
  const c = clock(T0 + 30 * 60_000);
  const POOL = 'Mig11111111111111111111111111111111111111111';
  let tradesFetched = 0;
  const f = fakeFetch((url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/new_pools') && u.searchParams.get('page') === '1') {
      return {
        body: {
          data: [
            {
              attributes: { address: POOL, name: 'MIG / SOL', pool_created_at: new Date(T0).toISOString(), reserve_in_usd: '900000', volume_usd: { h24: '500000' } },
              relationships: { base_token: { data: { id: 'solana_TokenMIG' } }, dex: { data: { id: 'pumpswap' } } },
            },
          ],
        },
      };
    }
    if (u.pathname.endsWith('/new_pools') || u.pathname.endsWith('/trending_pools')) return { body: { data: [] } };
    if (u.pathname.endsWith('/trades')) {
      tradesFetched++;
      return { body: { data: [rawTrade(0, 'MIGRATOR', 569_931)], meta: { next_cursor: null } } };
    }
    if (u.pathname.endsWith('/tokens/TokenMIG/info')) {
      return { body: { data: { attributes: { launchpad_details: { completed: true, completed_at: new Date(T0).toISOString(), migrated_destination_pool_address: POOL } } } } };
    }
    if (u.pathname.includes('/pools/multi/')) return { body: { data: [] } };
    return { status: 404 };
  });
  const db = memDb();
  const cg = makeCoinGecko({ db, config: testConfig().coingecko, fetchImpl: f.fn, now: c.now });
  await runSniperCycle({ db, cg, now: c.now });
  const row = rowToReceipt(db.prepare('SELECT * FROM sniper_pools').get() as never, true);
  assert.equal(row.poolKind, 'migration');
  assert.equal(tradesFetched, 0);
  assert.equal(row.first60s.top1SharePct, null);
  assert.deepEqual(row.topBuyers, []);
  assert.equal(boardSummary([row]).completeReceipts, 0);
});

test('migration adds the new columns to an old database, idempotently, keeping its rows', () => {
  const old = new DatabaseSync(':memory:');
  old.exec(`CREATE TABLE sniper_pools (pool_address TEXT PRIMARY KEY, top3_share_pct REAL, reached_first_trade INTEGER, analyzed_at INTEGER)`);
  old.prepare('INSERT INTO sniper_pools VALUES (?, ?, ?, ?)').run('OLD', 42, 1, 1);
  const added = migrate(old);
  assert.deepEqual(added, [
    'pool_kind',
    'first_block',
    'first_block_buys',
    'first_block_unique_buyers',
    'first_block_volume_usd',
    'first_block_share_pct',
    'first_2s_buys',
    'first_2s_unique_buyers',
    'first_2s_volume_usd',
    'first_2s_share_pct',
  ]);
  assert.deepEqual(migrate(old), []);
  const r = old.prepare('SELECT pool_address, top3_share_pct, pool_kind, first_2s_share_pct FROM sniper_pools').get() as Record<string, unknown>;
  assert.deepEqual({ ...r }, { pool_address: 'OLD', top3_share_pct: 42, pool_kind: 'launch', first_2s_share_pct: null });
  // A fresh database already has everything.
  assert.deepEqual(migrate(openDb(':memory:')), []);
});

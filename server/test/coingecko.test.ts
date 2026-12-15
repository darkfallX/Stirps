import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoinGeckoError, makeCoinGecko, normalisePool, num } from '../src/coingecko.ts';
import { decodeSeed, loadConfig, parseEnvFile, redact } from '../src/env.ts';
import { TEST_CG_KEY, clock, fakeFetch, memDb, testConfig } from './helpers.ts';

test('sends the configured header and key to the configured base', async () => {
  const f = fakeFetch(() => ({ body: { ok: 1 } }));
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn });
  await cg.get('/simple/price?ids=solana', 1000);
  assert.equal(f.calls[0]?.url, 'https://pro-api.coingecko.test/api/v3/simple/price?ids=solana');
  assert.equal(f.calls[0]?.headers['x-cg-pro-api-key'], TEST_CG_KEY);
});

test('cache TTL: hit within TTL, refetch after', async () => {
  const c = clock();
  let n = 0;
  const f = fakeFetch(() => ({ body: { n: ++n } }));
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn, now: c.now });
  const a = await cg.get<{ n: number }>('/x', 25_000);
  const b = await cg.get<{ n: number }>('/x', 25_000);
  assert.deepEqual([a.data?.n, a.cached, b.data?.n, b.cached], [1, false, 1, true]);
  c.advance(25_001);
  const d = await cg.get<{ n: number }>('/x', 25_000);
  assert.deepEqual([d.data?.n, d.cached], [2, false]);
  assert.equal(cg.stats.calls, 2);
  assert.equal(cg.stats.cacheHits, 1);
});

test('in-flight de-duplication: concurrent requests make one call', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const f = fakeFetch(async () => {
    await gate;
    return { body: { v: 1 } };
  });
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn });
  const all = Promise.all(Array.from({ length: 10 }, () => cg.get('/same', 1000)));
  release();
  const res = await all;
  assert.equal(f.calls.length, 1);
  assert.equal(cg.stats.deduped, 9);
  assert.ok(res.every((r) => (r.data as { v: number }).v === 1));
});

test('errors never contain the key, even when the transport error does', async () => {
  const f = fakeFetch(() => {
    throw new Error(`socket hang up while sending x-cg-pro-api-key: ${TEST_CG_KEY}`);
  });
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn });
  await assert.rejects(cg.get('/boom', 1000), (e: unknown) => {
    assert.ok(e instanceof CoinGeckoError);
    assert.equal(e.message.includes(TEST_CG_KEY), false);
    assert.match(e.message, /\[redacted\]/);
    return true;
  });
  const g = fakeFetch(() => ({ status: 401, body: { error: 'bad key' } }));
  const cg2 = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: g.fn });
  await assert.rejects(cg2.get('/x', 1000), (e: unknown) => e instanceof CoinGeckoError && e.status === 401 && !e.message.includes(TEST_CG_KEY));
});

test('stale-on-error: expired copy is served and labelled stale', async () => {
  const c = clock();
  let fail = false;
  const f = fakeFetch(() => (fail ? { status: 500 } : { body: { v: 'old' } }));
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn, now: c.now });
  await cg.get('/s', 1000);
  c.advance(5000);
  fail = true;
  const r = await cg.get<{ v: string }>('/s', 1000);
  assert.deepEqual([r.data?.v, r.stale], ['old', true]);
});

test('allow404 caches an honest null', async () => {
  const f = fakeFetch(() => ({ status: 404 }));
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn });
  assert.equal((await cg.get('/t', 1000, { allow404: true })).data, null);
  await assert.rejects(cg.get('/u', 1000), CoinGeckoError);
});

test('rate limiter waits instead of exceeding the per-minute budget', async () => {
  const c = clock();
  const f = fakeFetch(() => ({ body: {} }));
  const waits: number[] = [];
  // Fake sleep: records the requested wait and advances the fake clock by it.
  const sleep = async (ms: number) => {
    waits.push(ms);
    c.advance(ms);
  };
  const cg = makeCoinGecko({ db: memDb(), config: testConfig().coingecko, fetchImpl: f.fn, now: c.now, perMinute: 2, sleep });
  await cg.get('/a', 1);
  c.advance(1_000);
  await cg.get('/b', 1);
  assert.deepEqual(waits, []);
  await cg.get('/c', 1); // third call in the same minute must wait for the first to age out
  assert.deepEqual(waits, [59_000]);
  assert.equal(f.calls.length, 3);
});

test('unconfigured client refuses cleanly', async () => {
  const cg = makeCoinGecko({ db: memDb(), config: null });
  assert.equal(cg.configured, false);
  await assert.rejects(cg.get('/x', 1), (e: unknown) => e instanceof CoinGeckoError && e.status === 503);
});

test('num/normalisePool never invent values', () => {
  assert.deepEqual([num(null), num(undefined), num(''), num('abc'), num('1.5'), num(2)], [null, null, null, null, 1.5, 2]);
  const p = normalisePool({ attributes: { address: 'P', reserve_in_usd: null }, relationships: { base_token: { data: { id: 'solana_T' } } } });
  assert.equal(p.liquidityUsd, null);
  assert.equal(p.baseToken, 'T');
  assert.equal(p.fdvUsd, null);
});

test('env: parse, seed decoding, defaults and redact', () => {
  assert.deepEqual(parseEnvFile('# c\nA=1\nB="two"\n bad line\nC=\n'), { A: '1', B: 'two', C: '' });
  const hex = 'ab'.repeat(32);
  assert.equal(decodeSeed(hex).length, 32);
  assert.equal(decodeSeed(Buffer.alloc(32, 1).toString('base64')).length, 32);
  assert.equal(decodeSeed(JSON.stringify(Array.from({ length: 64 }, (_, i) => i))).length, 32);
  assert.throws(() => decodeSeed('abcd'));
  const cfg = loadConfig({ DB_PATH: ':memory:' } as NodeJS.ProcessEnv);
  assert.equal(cfg.coingecko, null);
  assert.equal(cfg.port, 8787);
  assert.equal(cfg.cluster, 'devnet');
  assert.equal(cfg.programId, 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy');
  const withCg = loadConfig({ DB_PATH: ':memory:', CG_PRO_KEY: 'k'.repeat(20), CG_BASE: 'https://pro-api.coingecko.com', CG_HEADER: 'x-cg-pro-api-key' } as NodeJS.ProcessEnv);
  assert.equal(withCg.coingecko?.base, 'https://pro-api.coingecko.com/api/v3');
  assert.throws(() => loadConfig({ DB_PATH: ':memory:', CLUSTER: 'testnet' } as NodeJS.ProcessEnv));
  assert.equal(redact(`a ${TEST_CG_KEY} b ${TEST_CG_KEY}`, [TEST_CG_KEY]), 'a [redacted] b [redacted]');
});

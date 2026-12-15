// End-to-end route tests through createServerApp (no port bound).
import assert from 'node:assert/strict';
import { verify } from 'node:crypto';
import { test } from 'node:test';
import { createServerApp } from '../src/app.ts';
import type { AppRequest } from '../src/app.ts';
import { decodePubkey } from '../src/base58.ts';
import { makeCoinGecko } from '../src/coingecko.ts';
import type { Cluster } from '../src/env.ts';
import { addJudgeCode, judgePseudoMint, makePassSigner, publicKeyFromRaw } from '../src/pass.ts';
import type { RpcCall } from '../src/sgt.ts';
import { TEST_CG_KEY, clock, fakeFetch, fixtureRpc, memDb, testConfig, testWallet } from './helpers.ts';

const FAUCET_SEED = new Uint8Array(32).fill(7);

const LAUNCH = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const SGT_MINT = '5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj';

function setup(opts: { cluster?: Cluster; cg?: (url: string) => { status?: number; body?: unknown }; withSgt?: boolean; faucet?: boolean; devnetRpc?: RpcCall } = {}) {
  const db = memDb();
  const c = clock();
  const wallet = testWallet();
  const f = fakeFetch(opts.cg ?? (() => ({ status: 404 })));
  const { rpc, calls: rpcCalls } = fixtureRpc(wallet.raw, { withSgt: opts.withSgt });
  const config = testConfig({ cluster: opts.cluster ?? 'devnet', faucetSeed: opts.faucet ? FAUCET_SEED : null });
  const signer = makePassSigner(config.passSignerSeed);
  const app = createServerApp({ config, db, cg: makeCoinGecko({ db, config: config.coingecko, fetchImpl: f.fn, now: c.now }), signer, mainnetRpc: rpc, devnetRpc: opts.devnetRpc, now: c.now });
  const call = (method: string, path: string, body?: unknown, ip = '9.9.9.9') => app.handle({ method, path, body, ip } satisfies AppRequest);
  const signIn = async () => {
    const ch = await call('POST', '/api/auth/challenge', { wallet: wallet.address });
    assert.equal(ch.status, 200);
    const b = ch.body as { nonce: string; message: string };
    return { nonce: b.nonce, signature: Buffer.from(wallet.sign(b.message)).toString('base64') };
  };
  return { app, call, signIn, wallet, signer, db, clock: c, fetch: f, rpcCalls };
}

test('health reports config without secrets', async () => {
  const { call, signer } = setup();
  const r = await call('GET', '/health');
  assert.equal(r.status, 200);
  const b = r.body as Record<string, unknown>;
  assert.equal(b.ok, true);
  assert.equal(b.coingeckoConfigured, true);
  assert.equal(b.passSignerPubkey, signer.publicKey);
  assert.equal(b.cluster, 'devnet');
  assert.equal(b.sniperPoolsCount, 0);
  assert.equal(JSON.stringify(b).includes(TEST_CG_KEY), false);
});

test('prices: real-shaped data, attribution, honest nulls', async () => {
  const { call } = setup({
    cg: () => ({ body: { solana: { usd: 57.84, usd_24h_change: 0.31, last_updated_at: 1797191907 }, 'usd-coin': { usd: 0.9997 } } }),
  });
  const r = await call('GET', '/api/prices');
  assert.equal(r.status, 200);
  const b = r.body as { sol: { usd: number }; usdc: { usd: number; change24hPct: number | null }; attribution: string; fetchedAt: number };
  assert.equal(b.sol.usd, 57.84);
  assert.equal(b.usdc.change24hPct, null);
  assert.equal(b.attribution, 'Data by CoinGecko API');
  assert.equal(typeof b.fetchedAt, 'number');
});

test('upstream failure gives a clean 502 with no key', async () => {
  const { call } = setup({ cg: () => ({ status: 500 }) });
  const r = await call('GET', '/api/prices');
  assert.equal(r.status, 502);
  assert.equal(JSON.stringify(r.body).includes(TEST_CG_KEY), false);
  assert.equal((r.body as { error: { code: string } }).error.code, 'UPSTREAM_COINGECKO');
});

test('token route merges data, tolerates empty top holders, and 404s unknown tokens', async () => {
  const TOKEN = 'AejoXuZM4ATs1bv2wk8iKiBUKNoBnxnnS4bzUDPxpump';
  const POOL = '5YKGbzxj6pu3tvoFXi4hvNfA8hNWKhq7ruFqvsco5kh4';
  const { call } = setup({
    cg: (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith(`/tokens/${TOKEN}`)) {
        return { body: { data: { attributes: { name: 'X', symbol: 'X', price_usd: '0.01', fdv_usd: null }, relationships: { top_pools: { data: [{ id: `solana_${POOL}` }] } } } } };
      }
      if (u.pathname.endsWith('/info')) return { body: { data: { attributes: { holders: { count: 1518 } } } } };
      if (u.pathname.endsWith('/top_holders')) return { body: { data: { attributes: { holders: [] } } } };
      if (u.pathname.includes('/ohlcv/hour')) return { body: { data: { attributes: { ohlcv_list: [[1, '1', '2', '0.5', '1.5', '100']] } } } };
      return { status: 404 };
    },
  });
  const r = await call('GET', `/api/tokens/${TOKEN}`);
  assert.equal(r.status, 200);
  const b = r.body as Record<string, unknown>;
  assert.equal(b.priceUsd, 0.01);
  assert.equal(b.fdvUsd, null);
  assert.deepEqual(b.topHolders, []);
  assert.equal((b.holders as { count: number }).count, 1518);
  assert.equal(b.topPool, POOL);
  assert.deepEqual(b.ohlcvHourly, [{ t: 1, o: 1, h: 2, l: 0.5, c: 1.5, v: 100 }]);
  assert.equal((await call('GET', `/api/tokens/${LAUNCH}`)).status, 404);
  assert.equal((await call('GET', '/api/tokens/not-an-address')).status, 400);
});

test('seeker pass: SIWS + real SGT bytes -> signed pass the program would accept', async () => {
  const { call, signIn, wallet, signer } = setup();
  const r = await call('POST', '/api/pass/seeker', { wallet: wallet.address, launch: LAUNCH, ...(await signIn()) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = r.body as { kind: string; mint: string; memberNumber: number; cluster: number; messageBase64: string; signatureBase64: string; signerPubkey: string; expiry: number };
  assert.equal(p.kind, 'seeker');
  assert.equal(p.mint, SGT_MINT);
  assert.equal(p.memberNumber, 20);
  assert.equal(p.cluster, 1);
  const msg = Buffer.from(p.messageBase64, 'base64');
  assert.equal(msg.subarray(0, 14).toString('ascii'), 'STIRPS_PASS_V1');
  assert.deepEqual(Buffer.from(msg.subarray(47, 79)), Buffer.from(decodePubkey(LAUNCH)));
  assert.deepEqual(Buffer.from(msg.subarray(79, 111)), Buffer.from(wallet.raw));
  assert.deepEqual(Buffer.from(msg.subarray(111, 143)), Buffer.from(decodePubkey(SGT_MINT)));
  assert.equal(msg.readBigInt64LE(143), BigInt(p.expiry));
  assert.equal(p.signerPubkey, signer.publicKey);
  assert.ok(verify(null, msg, publicKeyFromRaw(decodePubkey(signer.publicKey)), Buffer.from(p.signatureBase64, 'base64')));
  assert.equal(r.headers?.['cache-control'], 'no-store');
});

test('seeker pass: replayed nonce, wrong wallet signature and no SGT are refused', async () => {
  const s = setup();
  const auth = await s.signIn();
  assert.equal((await s.call('POST', '/api/pass/seeker', { wallet: s.wallet.address, launch: LAUNCH, ...auth })).status, 200);
  const replay = await s.call('POST', '/api/pass/seeker', { wallet: s.wallet.address, launch: LAUNCH, ...auth });
  assert.deepEqual([replay.status, (replay.body as { error: { code: string } }).error.code], [401, 'NONCE_USED']);

  const ch = (await s.call('POST', '/api/auth/challenge', { wallet: s.wallet.address })).body as { nonce: string; message: string };
  const forged = Buffer.from(testWallet().sign(ch.message)).toString('base64');
  const bad = await s.call('POST', '/api/pass/seeker', { wallet: s.wallet.address, launch: LAUNCH, nonce: ch.nonce, signature: forged });
  assert.deepEqual([bad.status, (bad.body as { error: { code: string } }).error.code], [401, 'BAD_SIGNATURE']);

  const n = setup({ withSgt: false });
  const none = await n.call('POST', '/api/pass/seeker', { wallet: n.wallet.address, launch: LAUNCH, ...(await n.signIn()) });
  assert.deepEqual([none.status, (none.body as { error: { code: string } }).error.code], [403, 'NO_SEEKER_GENESIS_TOKEN']);
});

test('seeker pass: expired challenge is refused', async () => {
  const s = setup();
  const auth = await s.signIn();
  s.clock.advance(5 * 60_000 + 1);
  const r = await s.call('POST', '/api/pass/seeker', { wallet: s.wallet.address, launch: LAUNCH, ...auth });
  assert.equal((r.body as { error: { code: string } }).error.code, 'NONCE_EXPIRED');
});

test('judge pass: valid code -> judge tag, deterministic pseudo-mint, banner; bad code refused', async () => {
  const s = setup();
  addJudgeCode(s.db, 'judge-demo-code-1', 'demo', s.clock.now());
  const r = await s.call('POST', '/api/pass/judge', { wallet: s.wallet.address, launch: LAUNCH, code: 'judge-demo-code-1', ...(await s.signIn()) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = r.body as { kind: string; banner: string; mint: string; messageBase64: string };
  assert.equal(p.kind, 'judge');
  assert.equal(p.banner, 'Judge pass · devnet · not a Seeker');
  const msg = Buffer.from(p.messageBase64, 'base64');
  assert.equal(msg.subarray(0, 15).toString('ascii'), 'STIRPS_JUDGE_V1');
  assert.deepEqual(Buffer.from(msg.subarray(112, 144)), Buffer.from(judgePseudoMint('judge-demo-code-1')));
  assert.deepEqual(Buffer.from(decodePubkey(p.mint)), Buffer.from(judgePseudoMint('judge-demo-code-1')));

  const wrong = await s.call('POST', '/api/pass/judge', { wallet: s.wallet.address, launch: LAUNCH, code: 'judge-not-real', ...(await s.signIn()) });
  assert.deepEqual([wrong.status, (wrong.body as { error: { code: string } }).error.code], [403, 'JUDGE_CODE_INVALID']);
});

test('mainnet refuses judge and seeker passes', async () => {
  const s = setup({ cluster: 'mainnet' });
  addJudgeCode(s.db, 'judge-demo-code-1', 'demo', s.clock.now());
  const j = await s.call('POST', '/api/pass/judge', { wallet: s.wallet.address, launch: LAUNCH, code: 'judge-demo-code-1', ...(await s.signIn()) });
  assert.deepEqual([j.status, (j.body as { error: { code: string } }).error.code], [403, 'JUDGE_PASS_DISABLED']);
  const k = await s.call('POST', '/api/pass/seeker', { wallet: s.wallet.address, launch: LAUNCH, ...(await s.signIn()) });
  assert.deepEqual([k.status, (k.body as { error: { code: string } }).error.code], [403, 'PASS_DEVNET_ONLY']);
});

test('SGT status route verifies and caches for 60s', async () => {
  const s = setup();
  const a = await s.call('GET', `/api/sgt/${s.wallet.address}`);
  assert.deepEqual(a.body, { verified: true, sgtMint: SGT_MINT, memberNumber: 20, count: 1, skrName: null });
  await s.call('GET', `/api/sgt/${s.wallet.address}`);
  assert.equal(s.rpcCalls.filter((m) => m === 'getTokenAccountsByOwner').length, 1);
  s.clock.advance(60_001);
  await s.call('GET', `/api/sgt/${s.wallet.address}`);
  assert.equal(s.rpcCalls.filter((m) => m === 'getTokenAccountsByOwner').length, 2);
  const n = setup({ withSgt: false });
  assert.deepEqual((await n.call('GET', `/api/sgt/${n.wallet.address}`)).body, { verified: false, skrName: null });
});

test('request validation, 404, 405 and the refresh rate limit', async () => {
  const s = setup();
  assert.equal((await s.call('POST', '/api/auth/challenge', { wallet: 'x' })).status, 400);
  assert.equal((await s.call('POST', '/api/pass/seeker', { wallet: s.wallet.address, launch: LAUNCH, nonce: 'zz', signature: 'x' })).status, 400);
  assert.equal((await s.call('GET', '/api/nope')).status, 404);
  assert.equal((await s.call('GET', '/api/auth/challenge')).status, 405);
  assert.equal((await s.call('GET', '/api/sniper-board/not-a-pool')).status, 400);
  assert.equal((await s.call('GET', `/api/sniper-board/${LAUNCH}`)).status, 404);
  assert.equal((await s.call('POST', '/api/sniper-board/refresh')).status, 202);
  const second = await s.call('POST', '/api/sniper-board/refresh');
  assert.equal(second.status, 429);
  const board = await s.call('GET', '/api/sniper-board');
  assert.equal((board.body as { attribution: string }).attribution, 'Data by CoinGecko API');
});

test('notifications register and status (no tokens leaked)', async () => {
  const s = setup();
  const r = await s.call('POST', '/api/notifications/register', { token: 'ExponentPushToken[abcdefghij1234567890]', platform: 'android', launches: [LAUNCH] });
  assert.equal(r.status, 200);
  assert.equal((await s.call('POST', '/api/notifications/register', { token: 'bad', platform: 'android' })).status, 400);
  const st = await s.call('GET', '/api/notifications/status');
  assert.deepEqual(st.body, { devices: 1, android: 1, ios: 0 });
});

test('GET /favicon.png serves the Stirps icon for wallets', async () => {
  const s = setup();
  const r = await s.call('GET', '/favicon.png');
  assert.equal(r.status, 200);
  assert.equal(r.headers?.['content-type'], 'image/png');
  assert.equal(r.headers?.['cache-control'], 'public, max-age=86400');
  assert.ok(r.body instanceof Uint8Array);
  assert.deepEqual([...(r.body as Uint8Array).subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature');
});

// ---------------------------------------------------------------- devnet faucet
function faucetRpc(fail = false) {
  const calls: string[] = [];
  const rpc: RpcCall = async (method) => {
    calls.push(method);
    if (method === 'getLatestBlockhash') return { value: { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 1 } };
    if (fail) throw new Error('blockhash expired');
    return '5AKyyidY5tpbsnz8WGmmVeRyXhWHtXHa4R7KTZaAm6oDmZFGz1FfDHZKjK8c5uoYkHkgfvwEvSCdsLifeV3rDQ1R';
  };
  return { rpc, calls };
}

test('faucet: devnet drip of 0.15 SOL, then 429 for the same wallet within 24 h', async () => {
  const r = faucetRpc();
  const s = setup({ faucet: true, devnetRpc: r.rpc });
  const health = (await s.call('GET', '/health')).body as { faucetConfigured: boolean; faucetPubkey: string };
  assert.equal(health.faucetConfigured, true);
  assert.match(health.faucetPubkey, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  const ok = await s.call('POST', '/api/devnet/faucet', { wallet: s.wallet.address });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, {
    signature: '5AKyyidY5tpbsnz8WGmmVeRyXhWHtXHa4R7KTZaAm6oDmZFGz1FfDHZKjK8c5uoYkHkgfvwEvSCdsLifeV3rDQ1R',
    lamports: 150_000_000,
    explorerUrl: 'https://explorer.solana.com/tx/5AKyyidY5tpbsnz8WGmmVeRyXhWHtXHa4R7KTZaAm6oDmZFGz1FfDHZKjK8c5uoYkHkgfvwEvSCdsLifeV3rDQ1R?cluster=devnet',
  });
  assert.deepEqual(r.calls, ['getLatestBlockhash', 'sendTransaction']);
  const again = await s.call('POST', '/api/devnet/faucet', { wallet: s.wallet.address });
  assert.deepEqual([again.status, (again.body as { error: { code: string } }).error.code], [429, 'RATE_LIMITED']);
  s.clock.advance(24 * 60 * 60_000 + 1);
  assert.equal((await s.call('POST', '/api/devnet/faucet', { wallet: s.wallet.address })).status, 200);
});

test('faucet: 403 on mainnet, 503 when not configured, 400 for a bad or self address', async () => {
  const main = setup({ cluster: 'mainnet', faucet: true, devnetRpc: faucetRpc().rpc });
  const m = await main.call('POST', '/api/devnet/faucet', { wallet: main.wallet.address });
  assert.deepEqual([m.status, (m.body as { error: { code: string } }).error.code], [403, 'FAUCET_DEVNET_ONLY']);
  const off = setup();
  assert.equal(((await off.call('GET', '/health')).body as { faucetConfigured: boolean }).faucetConfigured, false);
  const o = await off.call('POST', '/api/devnet/faucet', { wallet: off.wallet.address });
  assert.deepEqual([o.status, (o.body as { error: { code: string } }).error.code], [503, 'FAUCET_UNAVAILABLE']);
  const s = setup({ faucet: true, devnetRpc: faucetRpc().rpc });
  assert.equal((await s.call('POST', '/api/devnet/faucet', { wallet: 'not-an-address' })).status, 400);
  const self = ((await s.call('GET', '/health')).body as { faucetPubkey: string }).faucetPubkey;
  assert.equal((await s.call('POST', '/api/devnet/faucet', { wallet: self })).status, 400);
});

test('faucet: a failed send does not use up the wallet; errors never contain the seed', async () => {
  const bad = faucetRpc(true);
  const s = setup({ faucet: true, devnetRpc: bad.rpc });
  const r = await s.call('POST', '/api/devnet/faucet', { wallet: s.wallet.address });
  assert.deepEqual([r.status, (r.body as { error: { code: string } }).error.code], [502, 'FAUCET_SEND_FAILED']);
  const text = JSON.stringify(r.body) + JSON.stringify((await s.call('GET', '/health')).body);
  assert.ok(!text.includes(Buffer.from(FAUCET_SEED).toString('hex')));
  assert.ok(!text.includes(Buffer.from(FAUCET_SEED).toString('base64')));
  // The wallet can try again (only the IP counter moved).
  const retry = await s.call('POST', '/api/devnet/faucet', { wallet: s.wallet.address });
  assert.equal(retry.status, 502);
});

test('faucet: at most 15 drips per IP per day', async () => {
  const s = setup({ faucet: true, devnetRpc: faucetRpc().rpc });
  let last = 0;
  for (let i = 0; i < 16; i++) last = (await s.call('POST', '/api/devnet/faucet', { wallet: testWallet().address }, '7.7.7.7')).status;
  assert.equal(last, 429);
});

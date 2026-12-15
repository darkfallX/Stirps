import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fetchPool, poolVaults, poolView } from './pool.ts'
import { decodeLaunch, type Launch } from './stirps.ts'

const LIB_URL = new URL('../../../anchor/tests/integration/lib.mjs', import.meta.url).href
const L = await import(LIB_URL)
const F = JSON.parse(readFileSync(new URL('./fixtures/accounts.json', import.meta.url), 'utf8'))
// STPD's terms from the seed dry run: 0.0001 SOL per coin, 6 decimals.
const stpd = (over: Partial<Launch> = {}): Launch => ({
  ...decodeLaunch(Uint8Array.from(Buffer.from(F.launch.hex, 'hex'))),
  priceNum: 1n,
  priceDen: 10n,
  coinDecimals: 6,
  state: 'PoolOpen',
  ...over,
})

test('vaults match the validator-proven Raydium PDAs, for both mint orders', async () => {
  for (const coin of ['11111111111111111111111111111112', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL']) {
    const ps = L.stirpsPdas(L.keypairFromSeed(new Uint8Array(32).fill(9)).address, 2n).poolState
    const r = L.raydiumPdas(ps, coin)
    assert.deepEqual(await poolVaults(ps, coin), { coinVault: r.coinVault, wsolVault: r.wsolVault })
  }
})

test('STPD after open_pool (dry run): 0.12 SOL against 1,200 coins is exactly the launch price', () => {
  const v = poolView(stpd(), {
    solReserveLamports: 120_000_000n,
    coinReserve: 1_200_000_000n,
    lpSupply: 0n,
    solUsd: 200,
  })
  assert.equal(v.launchSol, 0.0001)
  assert.ok(Math.abs((v.spotSol as number) - 0.0001) < 1e-15)
  assert.ok(Math.abs(v.vsLaunchPct as number) < 1e-9)
  assert.ok(Math.abs((v.spotUsd as number) - 0.02) < 1e-12)
  assert.equal(v.liquidityUsd, 48)
  assert.equal(v.lpSupply, 0n)
})

test('price moves: half the coins in the pool doubles the price (+100%)', () => {
  const v = poolView(stpd(), {
    solReserveLamports: 120_000_000n,
    coinReserve: 600_000_000n,
    lpSupply: 0n,
    solUsd: null,
  })
  assert.ok(Math.abs((v.vsLaunchPct as number) - 100) < 1e-9)
  assert.equal(v.spotUsd, null, 'no SOL/USD, no USD figures')
  assert.equal(v.liquidityUsd, null)
})

test('missing or empty reserves give honest nulls, never zero prices', () => {
  for (const [s, c] of [
    [null, 1n],
    [1n, null],
    [0n, 5n],
    [5n, 0n],
  ] as const) {
    const v = poolView(stpd(), { solReserveLamports: s, coinReserve: c, lpSupply: null, solUsd: 200 })
    assert.equal(v.spotSol, null)
    assert.equal(v.spotUsd, null)
    assert.equal(v.vsLaunchPct, null)
  }
})

function stubFetch(byMethod: Record<string, unknown>) {
  const calls: { method: string; params: unknown[] }[] = []
  const f = (async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body)
    calls.push({ method, params })
    const key = method === 'getTokenAccountBalance' ? `${method}:${params[0]}` : method
    const v = byMethod[key]
    return {
      ok: true,
      json: async () => (v === undefined ? { error: { message: 'could not find account' } } : { result: v }),
    }
  }) as unknown as typeof fetch
  return { f, calls }
}

test('fetchPool reads both vaults and the LP mint from the RPC', async () => {
  const launch = stpd({
    poolState: L.stirpsPdas(L.keypairFromSeed(new Uint8Array(32).fill(9)).address, 2n).poolState,
    coinMint: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  })
  const { coinVault, wsolVault } = await poolVaults(launch.poolState, launch.coinMint)
  const { f, calls } = stubFetch({
    [`getTokenAccountBalance:${coinVault}`]: { value: { amount: '1200000000', decimals: 6 } },
    [`getTokenAccountBalance:${wsolVault}`]: { value: { amount: '120000000', decimals: 9 } },
    getTokenSupply: { value: { amount: '0', decimals: 9 } },
  })
  const v = await fetchPool({ rpcUrl: 'http://x', fetchImpl: f }, launch, 200)
  assert.equal(v.solReserveLamports, 120_000_000n)
  assert.equal(v.coinReserve, 1_200_000_000n)
  assert.equal(v.lpSupply, 0n)
  assert.equal(calls.find((c) => c.method === 'getTokenSupply')?.params[0], launch.lpMint)
})

test('fetchPool: a vault the RPC cannot find is null; a launch not yet PoolOpen makes no calls', async () => {
  const { f } = stubFetch({ getTokenSupply: { value: { amount: '0' } } })
  const v = await fetchPool({ rpcUrl: 'http://x', fetchImpl: f }, stpd(), 200)
  assert.equal(v.coinReserve, null)
  assert.equal(v.spotSol, null)
  const s = stubFetch({})
  const live = await fetchPool({ rpcUrl: 'http://x', fetchImpl: s.f }, stpd({ state: 'Live' }), 200)
  assert.equal(s.calls.length, 0)
  assert.equal(live.spotSol, null)
  assert.equal(live.launchSol, 0.0001)
})

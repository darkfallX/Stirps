import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ComparablePool } from './api.ts'
import { fdvComparison, impliedFdvUsd, median, summarizeComparables } from './create-launch-view.ts'

const pool = (o: Partial<ComparablePool>): ComparablePool => ({
  address: null,
  name: null,
  dex: 'pump-fun',
  baseToken: null,
  quoteToken: null,
  createdAt: null,
  priceUsd: null,
  fdvUsd: null,
  marketCapUsd: null,
  liquidityUsd: null,
  volume24hUsd: null,
  priceChange24hPct: null,
  buys24h: null,
  sells24h: null,
  source: 'new',
  ...o,
})

test('median ignores missing values and averages the middle pair', () => {
  assert.equal(median([3, null, 1, 2]), 2)
  assert.equal(median([4, 1, 3, 2]), 2.5)
  assert.equal(median([null, undefined, Number.NaN]), null)
  assert.equal(median([]), null)
})

test('summary: medians, duplicates counted once, newest launches first in the sample', () => {
  const pools = [
    pool({
      address: 'A',
      fdvUsd: 100,
      liquidityUsd: 10,
      volume24hUsd: 1,
      source: 'trending',
      createdAt: '2026-12-14T10:00:00Z',
    }),
    pool({ address: 'B', fdvUsd: 300, liquidityUsd: 30, volume24hUsd: 3, createdAt: '2026-12-14T09:00:00Z' }),
    pool({ address: 'C', fdvUsd: 200, liquidityUsd: null, volume24hUsd: 2, createdAt: '2026-12-14T11:00:00Z' }),
    pool({ address: 'C', fdvUsd: 9999, source: 'trending' }),
  ]
  const s = summarizeComparables(pools)
  assert.equal(s.count, 3)
  assert.equal(s.medianFdvUsd, 200)
  assert.equal(s.medianLiquidityUsd, 20)
  assert.equal(s.medianVolume24hUsd, 2)
  assert.deepEqual(
    s.sample.map((p) => p.address),
    ['C', 'B', 'A'],
  )
})

test('empty comparables give honest nulls', () => {
  assert.deepEqual(summarizeComparables([]), {
    count: 0,
    medianFdvUsd: null,
    medianLiquidityUsd: null,
    medianVolume24hUsd: null,
    sample: [],
  })
})

test('implied FDV and the comparison line', () => {
  // ROOT: 18,000 coins at 0.0001 SOL with SOL at $200 = $360.
  assert.equal(impliedFdvUsd(18_000, 0.0001, 200), 360)
  assert.equal(impliedFdvUsd(18_000, 0.0001, null), null)
  assert.equal(impliedFdvUsd(0, 0.0001, 200), null)
  assert.equal(fdvComparison(360, 36_000), '1% of the median recent Solana launch')
  assert.equal(fdvComparison(1, 36_000), '<1% of the median recent Solana launch')
  assert.equal(fdvComparison(72_000, 36_000), '2.0× the median recent Solana launch')
  assert.equal(fdvComparison(720_000, 36_000), '20× the median recent Solana launch')
  assert.equal(fdvComparison(36_500, 36_000), 'About the same as the median recent Solana launch')
  assert.equal(fdvComparison(360, null), null)
})

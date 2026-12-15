import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SniperReceipt } from './api.ts'
import {
  authorityStatus,
  changeTone,
  holderBuckets,
  sortReceipts,
  sparkGeometry,
  sparkValues,
  speedBarCaption,
  speedBarSegments,
  stirpsCeilingComparison,
} from './sniper-view.ts'

function receipt(o: Partial<SniperReceipt> & { pool: string }): SniperReceipt {
  return {
    poolKind: 'launch',
    baseToken: null,
    name: null,
    symbol: null,
    dex: 'pump-fun',
    poolCreatedAt: 0,
    graduated: null,
    graduationCompletedAt: null,
    first60s: {
      buys: 10,
      uniqueBuyers: 8,
      volumeUsd: 1000,
      top1SharePct: 10,
      top3SharePct: 30,
      top5SharePct: 40,
      top10SharePct: 60,
    },
    firstBlock: { block: 1, buys: 2, uniqueBuyers: 2, volumeUsd: 150, sharePct: 15 },
    first2s: { buys: 4, uniqueBuyers: 3, volumeUsd: 400, sharePct: 40 },
    reachedFirstTrade: true,
    initialPriceUsd: null,
    currentPriceUsd: null,
    changeSinceFirstTradePct: null,
    priceChange24hPct: null,
    liquidityUsd: null,
    volume24hUsd: null,
    holders: null,
    analyzedAt: 0,
    priceUpdatedAt: null,
    ...o,
  }
}

const A = receipt({
  pool: 'A',
  poolCreatedAt: 3,
  firstBlock: { block: 1, buys: 1, uniqueBuyers: 1, volumeUsd: 1, sharePct: 5 },
  first60s: { ...receipt({ pool: 'x' }).first60s, top3SharePct: 80 },
})
const B = receipt({
  pool: 'B',
  poolCreatedAt: 1,
  graduated: true,
  firstBlock: { block: 1, buys: 1, uniqueBuyers: 1, volumeUsd: 1, sharePct: 60 },
})
const C = receipt({ pool: 'C', poolCreatedAt: 2, reachedFirstTrade: false, firstBlock: null, first2s: null })
const M = receipt({ pool: 'M', poolCreatedAt: 9, poolKind: 'migration', graduated: true })

test('sorts and filters, never shows migration pools', () => {
  const ids = (f: Parameters<typeof sortReceipts>[1]) => sortReceipts([A, B, C, M], f).map((r) => r.pool)
  assert.deepEqual(ids('newest'), ['A', 'C', 'B'])
  assert.deepEqual(ids('launch_block'), ['B', 'A'], 'unreached first trades have no block share to rank')
  assert.deepEqual(ids('top3'), ['A', 'B'])
  assert.deepEqual(ids('graduated'), ['B'])
})

test('null shares sort last', () => {
  const N = receipt({ pool: 'N', firstBlock: { block: 1, buys: 0, uniqueBuyers: 0, volumeUsd: 0, sharePct: null } })
  assert.deepEqual(
    sortReceipts([N, A], 'launch_block').map((r) => r.pool),
    ['A', 'N'],
  )
})

test('speed bar: three non-overlapping widths that sum to exactly 100', () => {
  const s = speedBarSegments(receipt({ pool: 'x' }))
  assert.deepEqual(s, { known: true, launchBlockPct: 15, first2sAdditionalPct: 25, restOfMinutePct: 60 })
  for (const [b, t] of [
    [0, 0],
    [100, 100],
    [33.33, 66.67],
    [12.34, 12.34],
    [70, 40], // inconsistent rounding: 2 s can't be below the block
    [120, -5], // garbage is clamped
    [null, 30],
    [25, null],
  ] as const) {
    const r = receipt({
      pool: 'x',
      firstBlock: b === null ? null : { block: 1, buys: 1, uniqueBuyers: 1, volumeUsd: 1, sharePct: b },
      first2s: t === null ? null : { buys: 1, uniqueBuyers: 1, volumeUsd: 1, sharePct: t },
    })
    const g = speedBarSegments(r)
    for (const w of [g.launchBlockPct, g.first2sAdditionalPct, g.restOfMinutePct])
      assert.ok(w >= 0 && w <= 100, `${b}/${t}: ${w}`)
    assert.ok(Math.abs(g.launchBlockPct + g.first2sAdditionalPct + g.restOfMinutePct - 100) < 1e-9, `${b}/${t}`)
  }
})

test('speed bar: nothing is drawn before the first trade is reached', () => {
  assert.equal(speedBarSegments(C).known, false)
  assert.equal(speedBarSegments(receipt({ pool: 'x', firstBlock: null, first2s: null })).known, false)
  assert.equal(speedBarCaption(C), null)
})

test('caption says "bought in the launch block", never a guess about who', () => {
  const c = speedBarCaption(
    receipt({ pool: 'x', first60s: { ...receipt({ pool: 'x' }).first60s, top3SharePct: 46.8, uniqueBuyers: 58 } }),
  ) as string
  assert.equal(c, '15.0% bought in the launch block · 46.8% top 3 wallets · 58 buyers')
  assert.doesNotMatch(c, /bot/i)
})

test('Stirps comparison lines', () => {
  assert.deepEqual(stirpsCeilingComparison(10), [
    '0% launch-block advantage',
    'One fixed price for the whole window',
    'Max 10.00% per phone · equal split',
  ])
  assert.equal(stirpsCeilingComparison(null)[2], 'Equal split per phone')
})

test('price change tone: green up, ink with a true minus down, never red', () => {
  assert.deepEqual(changeTone(12.34), { text: '+12.3%', tone: 'up' })
  assert.deepEqual(changeTone(-4.5), { text: '−4.5%', tone: 'ink' })
  assert.deepEqual(changeTone(null), { text: '--', tone: 'none' })
})

test('holder buckets from the live CoinGecko shape (strings), and null when absent', () => {
  const live = { top_10: '40.3602', '11_20': '9.8132', '21_40': '11.681', rest: '38.1456' }
  assert.deepEqual(
    holderBuckets(live)?.map((b) => [b.label, b.pct]),
    [
      ['Top 10', 40.3602],
      ['11 to 20', 9.8132],
      ['21 to 40', 11.681],
      ['Rest', 38.1456],
    ],
  )
  assert.equal(holderBuckets(null), null)
  assert.equal(holderBuckets({}), null)
  assert.equal(holderBuckets({ top_10: 'n/a' }), null)
})

test('authority status: "no" is revoked, null is unknown (minutes-old coins)', () => {
  assert.equal(authorityStatus({ mintAuthority: 'no', freezeAuthority: null }, 'mint'), 'Revoked')
  assert.equal(authorityStatus({ mintAuthority: 'no', freezeAuthority: null }, 'freeze'), null)
  assert.equal(authorityStatus({ mintAuthority: 'yes', freezeAuthority: '7xKX' }, 'freeze'), 'Active')
})

test('sparkline: values oldest first; segments join point to point; end dot on the last point', () => {
  const v = sparkValues([
    { t: 3, o: 0, h: 0, l: 0, c: 3, v: 0 },
    { t: 1, o: 0, h: 0, l: 0, c: 1, v: 0 },
    { t: 2, o: 0, h: 0, l: 0, c: null, v: 0 },
    { t: 4, o: 0, h: 0, l: 0, c: 2, v: 0 },
  ])
  assert.deepEqual(v, [1, 3, 2])
  const g = sparkGeometry(v, 100, 58, 3)
  assert.equal(g.segments.length, 2)
  assert.deepEqual(g.end, { x: 97, y: 29 })
  // Segment centre ± half its length along its angle lands on both endpoints.
  const s = g.segments[0] as { x: number; y: number; length: number; angleDeg: number }
  const rad = (s.angleDeg * Math.PI) / 180
  assert.ok(Math.abs(s.x - (Math.cos(rad) * s.length) / 2 - 3) < 1e-9)
  assert.ok(Math.abs(s.y - (Math.sin(rad) * s.length) / 2 - 55) < 1e-9)
  assert.deepEqual(
    sparkGeometry([5, 5, 5], 100, 58).end,
    { x: 97, y: 29 },
    'flat series: level line through the middle',
  )
  assert.deepEqual(sparkGeometry([1], 100, 58), { segments: [], end: null })
  assert.deepEqual(sparkValues(null), [])
})

test('counts are singular at exactly 1', async () => {
  const { countNoun } = await import('./sniper-view.ts')
  assert.equal(countNoun(1, 'buy', 'buys'), '1 buy')
  assert.equal(countNoun(0, 'buy', 'buys'), '0 buys')
  assert.equal(countNoun(1204, 'wallet', 'wallets'), '1,204 wallets')
  assert.equal(countNoun(null, 'buy', 'buys'), '-- buys')
})

test('dex ids become readable venue names', async () => {
  const { dexLabel } = await import('./sniper-view.ts')
  assert.equal(dexLabel('pumpswap'), 'PumpSwap')
  assert.equal(dexLabel('pump-fun'), 'Pump.fun')
  assert.equal(dexLabel('raydium-launchlab'), 'LaunchLab')
  assert.equal(dexLabel('some-new_dex'), 'Some New Dex')
  assert.equal(dexLabel(null), null)
  assert.equal(dexLabel(''), null)
})

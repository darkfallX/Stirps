import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeLaunch, type Launch } from '../solana/stirps.ts'
import { pickWidgetLaunch, type WidgetLaunch } from './widget-data.ts'

const F = JSON.parse(readFileSync(new URL('../solana/fixtures/accounts.json', import.meta.url), 'utf8'))
const base = (): Launch => ({ ...decodeLaunch(Uint8Array.from(Buffer.from(F.launch.hex, 'hex'))) })
const L = (address: string, over: Partial<Launch>, name: string | null = null): WidgetLaunch => ({
  address,
  launch: { ...base(), state: 'Live', priceNum: 1n, priceDen: 10n, coinDecimals: 6, ...over },
  meta: name ? { name, symbol: name.slice(0, 4).toUpperCase(), decimals: 6, uri: null, tokenProgram: 'x' } : null,
})
const NOW = 10_000n

test('a live launch closing soonest wins over any upcoming one', () => {
  const p = pickWidgetLaunch(
    [
      L('UP', { windowStart: 10_100n, windowEnd: 20_000n }, 'Soon'),
      L('LATE', { windowStart: 9_000n, windowEnd: 50_000n }, 'Late close'),
      L('NEXT', { windowStart: 9_000n, windowEnd: 12_000n, totalParticipants: 12 }, 'Stirps Root'),
    ],
    NOW,
  )
  assert.equal(p.launchAddress, 'NEXT')
  assert.equal(p.statusLabel, 'Live · closes in')
  assert.equal(p.targetUnixSec, 12_000)
  assert.equal(p.title, 'Stirps Root')
  assert.equal(p.symbol, 'STIR')
  assert.equal(p.priceLabel, '0.0001 SOL per coin')
  assert.equal(p.detailLabel, '12 phones committed')
  assert.equal(p.updatedAt, 10_000)
})

test('no live launch: the upcoming one opening soonest', () => {
  const p = pickWidgetLaunch(
    [L('B', { windowStart: 30_000n, windowEnd: 40_000n }), L('A', { windowStart: 20_000n, windowEnd: 90_000n })],
    NOW,
  )
  assert.equal(p.launchAddress, 'A')
  assert.equal(p.statusLabel, 'Upcoming · opens in')
  assert.equal(p.targetUnixSec, 20_000)
  assert.equal(p.detailLabel, 'One price for every phone')
})

test('ended, closed, pooled and failed launches are never featured; empty state otherwise', () => {
  const p = pickWidgetLaunch(
    [
      L('ENDED', { windowStart: 1n, windowEnd: 9_999n }),
      L('CLOSED', { state: 'Closed', windowStart: 1n, windowEnd: 99_999n }),
      L('POOL', { state: 'PoolOpen', windowStart: 1n, windowEnd: 99_999n }),
      L('FAIL', { state: 'Failed', windowStart: 1n, windowEnd: 99_999n }),
    ],
    NOW,
  )
  assert.deepEqual(p, {
    hasLaunch: false,
    title: 'No launches yet',
    symbol: null,
    statusLabel: 'Tap to open Stirps',
    targetUnixSec: null,
    launchAddress: null,
    priceLabel: null,
    detailLabel: null,
    updatedAt: 10_000,
  })
  assert.equal(pickWidgetLaunch([], NOW).hasLaunch, false)
})

test('a coin without on-chain metadata shows its shortened mint, and one phone is singular', () => {
  const p = pickWidgetLaunch(
    [
      L('X', {
        windowStart: 1n,
        windowEnd: 20_000n,
        totalParticipants: 1,
        coinMint: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
      }),
    ],
    NOW,
  )
  assert.equal(p.title, 'ATok…8knL')
  assert.equal(p.symbol, null)
  assert.equal(p.detailLabel, '1 phone committed')
})

test('the payload survives JSON (what the native widget reads)', () => {
  const p = pickWidgetLaunch([L('NEXT', { windowStart: 9_000n, windowEnd: 12_000n })], NOW)
  assert.deepEqual(JSON.parse(JSON.stringify(p)), p)
})

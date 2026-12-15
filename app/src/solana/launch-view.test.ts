import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bucketOf, countdownTarget, equalShareNow, fillOf, formatCoins, formatSolAmount, maxSharePct, phaseOf, positionOf, priceSolPerCoin } from './launch-view.ts'
import { type CommitRecord, decodeLaunch, type Launch } from './stirps.ts'

const F = JSON.parse(readFileSync(new URL('./fixtures/accounts.json', import.meta.url), 'utf8'))
const base = (): Launch => ({ ...decodeLaunch(Uint8Array.from(Buffer.from(F.launch.hex, 'hex'))) })

/** A live launch: cap 1000, supply 2500, price 3/2 lamports per base unit, 6 decimals. */
function live(buckets: number[], over: Partial<Launch> = {}): Launch {
  return {
    ...base(),
    state: 'Live',
    perPhoneCap: 1000n,
    coinsForSale: 2500n,
    priceNum: 3n,
    priceDen: 2n,
    coinDecimals: 6,
    windowStart: 1000n,
    windowEnd: 2000n,
    commitBuckets: buckets,
    tgeUnlockBps: 2500,
    vestingDurationSecs: 100n,
    ...over,
  }
}
const bucketsOf = (levels: number[]) => {
  const b = new Array<number>(10).fill(0)
  for (const l of levels) b[l - 1] = (b[l - 1] ?? 0) + 1
  return b
}
const rec = (level: number, deposit: bigint, over: Partial<CommitRecord> = {}): CommitRecord => ({
  launch: 'L',
  buyer: 'B',
  sgtMint: 'M',
  level,
  depositLamports: deposit,
  passKind: 'DirectSgt',
  tokensClaimed: 0n,
  refundClaimed: false,
  refundedLamports: 0n,
  bump: 255,
  ...over,
})

test('phases and buckets from on-chain state + clock', () => {
  const l = live(bucketsOf([]))
  assert.equal(phaseOf(l, 999n), 'upcoming')
  assert.equal(phaseOf(l, 1000n), 'live')
  assert.equal(phaseOf(l, 1999n), 'live')
  assert.equal(phaseOf(l, 2000n), 'awaiting_close')
  assert.equal(phaseOf({ ...l, state: 'Closed' }, 0n), 'closed')
  assert.equal(phaseOf({ ...l, state: 'PoolOpen' }, 0n), 'pool_open')
  assert.equal(phaseOf({ ...l, state: 'Failed' }, 0n), 'failed')
  assert.deepEqual(
    (['upcoming', 'live', 'awaiting_close', 'closed', 'pool_open', 'failed'] as const).map(bucketOf),
    ['upcoming', 'live', 'ended', 'ended', 'ended', 'ended'],
  )
  assert.deepEqual(countdownTarget(l, 500n), { label: 'Starts in', at: 1000n })
  assert.deepEqual(countdownTarget(l, 1500n), { label: 'Window closes in', at: 2000n })
  assert.equal(countdownTarget(l, 2500n), null)
})

test('fill: percent under, multiple over; per-phone ceiling', () => {
  assert.deepEqual(fillOf(live(bucketsOf([10]))), { demand: 1000n, pct: 40, oversubscribed: false, label: '40%' })
  const over = fillOf(live(bucketsOf([1, 3, 10, 10, 10])))
  assert.equal(over.demand, 3400n)
  assert.equal(over.label, '1.36x')
  assert.equal(over.oversubscribed, true)
  assert.equal(maxSharePct(live([])), 40)
})

test('equal share now uses the real buckets (split.rs worked example: C* = 700)', () => {
  const e = equalShareNow(live(bucketsOf([1, 3, 10, 10, 10])))
  assert.equal(e.perCappedPhone, 700n)
  assert.equal(e.costPerCappedPhone, 1050n)
  assert.equal(equalShareNow(live(bucketsOf([10]))).perCappedPhone, null)
})

test('price per whole coin and amount formatting are exact', () => {
  // 3/2 lamports per base unit * 10^6 base units = 1,500,000 lamports = 0.0015 SOL
  assert.equal(priceSolPerCoin(live([])), 0.0015)
  assert.equal(formatSolAmount(0.0015), '0.0015 SOL')
  assert.equal(formatSolAmount(0.000012346), '0.00001235 SOL') // not a binary rounding tie
  assert.equal(formatSolAmount(1.5), '1.5 SOL')
  assert.equal(formatCoins(1_234_567_890n, 6), '1,234.5678')
  assert.equal(formatCoins(1_000_000n, 6), '1')
  assert.equal(formatCoins(0n, 9), '0')
})

test('position while live is projected from the buckets; refunds and vesting once settled', () => {
  const l = live(bucketsOf([1, 3, 10, 10, 10]))
  const p = positionOf(l, rec(10, 1500n), 1500n)
  assert.deepEqual([p.final, p.allocation, p.refundOwed, p.claimable], [false, 700n, 450n, 0n])

  const settled: Launch = { ...l, state: 'PoolOpen', oversubscribed: true, boundary: 3, capStar: 700n, totalAllocatedCoins: 2500n, leftoverCoins: 0n, poolOpenedAt: 3000n }
  const s = positionOf(settled, rec(10, 1500n, { tokensClaimed: 100n }), 3050n)
  assert.equal(s.final, true)
  assert.equal(s.allocation, 700n)
  assert.equal(s.vested, 437n) // 175 at TGE + 525 * 50/100 = 437.5 -> 437
  assert.equal(s.claimable, 337n)
  assert.equal(positionOf(settled, rec(10, 1500n, { refundClaimed: true }), 3050n).refundOwed, 0n)

  const failed = positionOf({ ...l, state: 'Failed' }, rec(10, 1500n, { refundedLamports: 450n }), 0n)
  assert.deepEqual([failed.allocation, failed.refundOwed], [0n, 1050n])
})

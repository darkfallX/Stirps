// Parity with crates/stirps-core/src/split.rs: the same worked examples, plus
// the same random brute-force and solvency checks the Rust tests run.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  allocation,
  computeSplit,
  costLamports,
  depositForLevel,
  levelAmount,
  maxSharePerPhonePct,
  minPoolCoinReserve,
  refundLamports,
  SplitError,
  totalDemand,
  totalRaisedLamports,
  vestedAmount,
} from './split.ts'

const bucketsOf = (levels: number[]) => {
  const b = new Array<number>(10).fill(0)
  for (const l of levels) b[l - 1] = (b[l - 1] ?? 0) + 1
  return b
}

test('levels are tenths of the cap (split.rs levels_are_tenths_of_the_cap)', () => {
  assert.equal(levelAmount(1000n, 1), 100n)
  assert.equal(levelAmount(1000n, 10), 1000n)
  assert.throws(() => levelAmount(1000n, 0), SplitError)
  assert.throws(() => levelAmount(1000n, 11), SplitError)
  assert.throws(() => levelAmount(1005n, 1), /CapNotDivisibleBy10/)
  assert.throws(() => levelAmount(0n, 1), /ZeroCap/)
})

test('undersubscribed: everyone gets their commit', () => {
  const o = computeSplit(1000n, 5000n, bucketsOf([1, 5, 10]))
  assert.deepEqual(o, { oversubscribed: false, boundary: 10, capStar: 1000n, allocated: 1600n, leftover: 3400n })
  assert.equal(allocation(o, 1000n), 1000n)
})

test('exactly full is not oversubscribed', () => {
  const o = computeSplit(1000n, 2000n, bucketsOf([10, 10]))
  assert.equal(o.oversubscribed, false)
  assert.equal(o.leftover, 0n)
})

test('oversubscribed worked example: C* = 700', () => {
  const b = bucketsOf([1, 3, 10, 10, 10])
  const o = computeSplit(1000n, 2500n, b)
  assert.equal(o.oversubscribed, true)
  assert.equal(o.capStar, 700n)
  assert.equal(o.allocated, 2500n)
  assert.equal(o.leftover, 0n)
  assert.deepEqual([allocation(o, 100n), allocation(o, 300n), allocation(o, 1000n)], [100n, 300n, 700n])
  // total_raised_worked_example: 150 + 450 + 3 * 1050 = 3750
  assert.equal(totalRaisedLamports(1000n, b, o, 3n, 2n), 3750n)
})

test('rounding dust: three full caps, supply 1000 -> C* 333, dust 1; cost rounds up to 500', () => {
  const b = bucketsOf([10, 10, 10])
  const o = computeSplit(1000n, 1000n, b)
  assert.deepEqual([o.capStar, o.allocated, o.leftover], [333n, 999n, 1n])
  assert.equal(costLamports(333n, 3n, 2n), 500n)
  assert.equal(totalRaisedLamports(1000n, b, o, 3n, 2n), 1500n)
})

test('supply smaller than phone count gives zero each', () => {
  const o = computeSplit(10n, 3n, bucketsOf([1, 1, 1, 1, 1]))
  assert.deepEqual([o.capStar, o.allocated, o.leftover], [0n, 0n, 3n])
})

test('deposits, price exactness, refund guard', () => {
  assert.equal(depositForLevel(1000n, 1, 3n, 2n), 150n)
  assert.equal(depositForLevel(1000n, 10, 3n, 2n), 1500n)
  assert.throws(() => depositForLevel(10n, 1, 3n, 2n), /PriceNotExactPerLevel/)
  assert.equal(refundLamports(1500n, 500n), 1000n)
  assert.throws(() => refundLamports(1n, 2n), /DepositBelowCost/)
})

test('vesting worked examples (split.rs vesting_*)', () => {
  const A = 1_000_000n
  assert.equal(vestedAmount(A, 2500, 100n, 1000n, 999n), 0n)
  assert.equal(vestedAmount(A, 2500, 100n, 1000n, 1000n), 250_000n)
  assert.equal(vestedAmount(A, 2500, 100n, 1000n, 1050n), 625_000n)
  assert.equal(vestedAmount(A, 2500, 100n, 1000n, 1099n), 992_500n)
  assert.equal(vestedAmount(A, 2500, 100n, 1000n, 1100n), A)
  assert.equal(vestedAmount(A, 0, 100n, 1000n, 1010n), 100_000n)
  assert.equal(vestedAmount(A, 10_000, 100n, 1000n, 1000n), A)
  assert.equal(vestedAmount(A, 0, 0n, 1000n, 1000n), A)
  assert.throws(() => vestedAmount(A, 10_001, 100n, 0n, 0n), /InvalidVesting/)
  // floor(a*(M-1)/M) = a - 3 for a = 2^64-1, M = 2^63-1
  const big = 2n ** 64n - 1n
  const M = 2n ** 63n - 1n
  assert.equal(vestedAmount(big, 0, M, 0n, M - 1n), big - 3n)
})

test('pool reserve and per-phone ceiling', () => {
  assert.equal(minPoolCoinReserve(1_000_000_000_000n, 4000), 400_000_000_000n)
  assert.equal(minPoolCoinReserve(3n, 3333), 1n)
  assert.equal(maxSharePerPhonePct(10_000_000_000n, 1_000_000_000_000n), 1)
  assert.equal(maxSharePerPhonePct(1n, 3n), 33.3333)
})

// Small deterministic PRNG, the same idea as the Rust tests.
function lcg(seed: bigint) {
  let s = seed
  return (n: number) => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n)
    return Number((s >> 11n) % BigInt(n))
  }
}

test('C* matches an independent brute force on 3,000 random launches; dust < capped phones', () => {
  const rnd = lcg(0x57177155n)
  for (let c = 0; c < 3000; c++) {
    const cap = BigInt((1 + rnd(1000)) * 10)
    const levels = Array.from({ length: rnd(40) }, () => 1 + rnd(10))
    const commits = levels.map((l) => levelAmount(cap, l))
    const demand = commits.reduce((a, b) => a + b, 0n)
    const supply = BigInt(rnd(Number(demand > 0n ? demand : 1n) * 2 + 1))
    const o = computeSplit(cap, supply, bucketsOf(levels))
    const allocs = commits.map((x) => allocation(o, x))
    assert.equal(allocs.reduce((a, b) => a + b, 0n), o.allocated, `case ${c}`)
    assert.equal(o.allocated + o.leftover, supply)
    assert.equal(totalDemand(cap, bucketsOf(levels)), demand)
    if (o.oversubscribed) {
      // brute force: the largest C with sum(min(c_i, C)) <= supply
      let lo = 0n
      let hi = cap
      while (lo < hi) {
        const mid = lo + (hi - lo + 1n) / 2n
        const f = commits.reduce((s, x) => s + (x < mid ? x : mid), 0n)
        if (f <= supply) lo = mid
        else hi = mid - 1n
      }
      assert.equal(o.capStar, lo, `case ${c}`)
      const capped = commits.filter((x) => x > o.capStar).length
      assert.ok(o.leftover < BigInt(capped), `case ${c}`)
    }
  }
})

test('vault solvency: total raised + refunds = deposits, exactly, on 2,000 random launches', () => {
  const rnd = lcg(0xc0ffeen)
  for (let c = 0; c < 2000; c++) {
    const cap = BigInt((1 + rnd(500)) * 20)
    const num = BigInt(1 + rnd(9))
    const den = 2n
    const levels = Array.from({ length: 1 + rnd(30) }, () => 1 + rnd(10))
    const b = bucketsOf(levels)
    const demand = totalDemand(cap, b)
    const o = computeSplit(cap, BigInt(rnd(Number(demand) * 2 + 1)), b)
    let deposits = 0n
    let refunds = 0n
    let costs = 0n
    for (const l of levels) {
      const d = depositForLevel(cap, l, num, den)
      const cost = costLamports(allocation(o, levelAmount(cap, l)), num, den)
      deposits += d
      costs += cost
      refunds += refundLamports(d, cost)
    }
    assert.equal(costs, totalRaisedLamports(cap, b, o, num, den), `case ${c}`)
    assert.equal(costs + refunds, deposits)
  }
})

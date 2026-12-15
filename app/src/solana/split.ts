// Exact BigInt mirror of crates/stirps-core/src/split.rs. No React Native
// imports, so Node's test runner checks it against the Rust worked examples.
// Every value the app shows about an equal split comes from these functions.

export const LEVELS = 10
export const BPS = 10_000n

export class SplitError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

function checkCap(cap: bigint): void {
  if (cap === 0n) throw new SplitError('ZeroCap')
  if (cap % 10n !== 0n) throw new SplitError('CapNotDivisibleBy10')
}

/** Coin base units committed at `level` (1..=10). */
export function levelAmount(cap: bigint, level: number): bigint {
  checkCap(cap)
  if (!Number.isInteger(level) || level < 1 || level > LEVELS) throw new SplitError('InvalidLevel')
  return (cap / 10n) * BigInt(level)
}

/** Exact lamports a buyer deposits to commit at `level`. */
export function depositForLevel(cap: bigint, level: number, priceNum: bigint, priceDen: bigint): bigint {
  if (priceNum === 0n || priceDen === 0n) throw new SplitError('InvalidPrice')
  const num = levelAmount(cap, level) * priceNum
  if (num % priceDen !== 0n) throw new SplitError('PriceNotExactPerLevel')
  return num / priceDen
}

export function totalDemand(cap: bigint, buckets: readonly number[]): bigint {
  checkCap(cap)
  const step = cap / 10n
  return buckets.reduce((sum, count, i) => sum + BigInt(count) * BigInt(i + 1) * step, 0n)
}

export interface SplitOutcome {
  oversubscribed: boolean
  boundary: number
  capStar: bigint
  allocated: bigint
  leftover: bigint
}

/** `compute_split`: the equal split if the window closed now (at most 10 iterations). */
export function computeSplit(cap: bigint, supply: bigint, buckets: readonly number[]): SplitOutcome {
  checkCap(cap)
  if (buckets.length !== LEVELS) throw new SplitError('BucketsLength')
  const step = cap / 10n
  const demand = totalDemand(cap, buckets)
  if (demand <= supply) {
    return { oversubscribed: false, boundary: LEVELS, capStar: cap, allocated: demand, leftover: supply - demand }
  }
  let below = 0n
  let above = buckets.reduce((s, c) => s + BigInt(c), 0n)
  for (let j = 0; j < LEVELS; j++) {
    const nextLevel = BigInt(j + 1) * step
    if (below + above * nextLevel >= supply) {
      const capStar = (supply - below) / above
      const allocated = below + above * capStar
      return { oversubscribed: true, boundary: j, capStar, allocated, leftover: supply - allocated }
    }
    const count = BigInt(buckets[j] ?? 0)
    below += count * nextLevel
    above -= count
  }
  throw new SplitError('Overflow')
}

export function allocation(outcome: SplitOutcome, committed: bigint): bigint {
  return outcome.oversubscribed ? (committed < outcome.capStar ? committed : outcome.capStar) : committed
}

/** Lamports charged for `allocated` coin base units, rounded up. */
export function costLamports(allocated: bigint, priceNum: bigint, priceDen: bigint): bigint {
  if (priceNum === 0n || priceDen === 0n) throw new SplitError('InvalidPrice')
  return (allocated * priceNum + priceDen - 1n) / priceDen
}

export function refundLamports(deposit: bigint, cost: bigint): bigint {
  if (cost > deposit) throw new SplitError('DepositBelowCost')
  return deposit - cost
}

export function totalRaisedLamports(cap: bigint, buckets: readonly number[], o: SplitOutcome, priceNum: bigint, priceDen: bigint): bigint {
  const cappedCost = costLamports(o.capStar, priceNum, priceDen)
  let total = 0n
  buckets.forEach((count, i) => {
    const fullyServed = !o.oversubscribed || i < o.boundary
    const each = fullyServed ? depositForLevel(cap, i + 1, priceNum, priceDen) : cappedCost
    total += BigInt(count) * each
  })
  return total
}

/** Coins a buyer may have claimed by `now` (nothing before the pool opens). */
export function vestedAmount(allocated: bigint, tgeUnlockBps: number, vestingDurationSecs: bigint, poolOpenedAt: bigint, now: bigint): bigint {
  if (tgeUnlockBps > 10_000 || tgeUnlockBps < 0 || vestingDurationSecs < 0n) throw new SplitError('InvalidVesting')
  if (now < poolOpenedAt) return 0n
  const elapsed = now - poolOpenedAt
  if (vestingDurationSecs === 0n || elapsed >= vestingDurationSecs) return allocated
  const tge = (allocated * BigInt(tgeUnlockBps)) / BPS
  return tge + ((allocated - tge) * elapsed) / vestingDurationSecs
}

export function minPoolCoinReserve(coinsForSale: bigint, poolShareBps: number): bigint {
  return (coinsForSale * BigInt(poolShareBps) + BPS - 1n) / BPS
}

/** The most of the sale one phone can ever hold: `per_phone_cap / coins_for_sale`, in percent. */
export function maxSharePerPhonePct(cap: bigint, coinsForSale: bigint): number {
  if (coinsForSale === 0n) return 0
  // Basis-point precision in BigInt, then to a 2-decimal percentage.
  return Number((cap * 1_000_000n) / coinsForSale) / 10_000
}

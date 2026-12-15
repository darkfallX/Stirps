// Pure view model for launches: phase, labels, fill, price, equal share now,
// and a buyer's position. No React Native imports; unit-tested with Node.
import { allocation, computeSplit, costLamports, levelAmount, maxSharePerPhonePct, refundLamports, type SplitOutcome, totalDemand, vestedAmount } from './split.ts'
import type { CommitRecord, Launch } from './stirps.ts'

export type Phase = 'upcoming' | 'live' | 'awaiting_close' | 'closed' | 'pool_open' | 'failed'
export type Bucket = 'live' | 'upcoming' | 'ended'

/** Where the launch is, from on-chain state and the clock (unix seconds). */
export function phaseOf(l: Pick<Launch, 'state' | 'windowStart' | 'windowEnd'>, nowSec: bigint): Phase {
  switch (l.state) {
    case 'Closed':
      return 'closed'
    case 'PoolOpen':
      return 'pool_open'
    case 'Failed':
      return 'failed'
    case 'Live':
      if (nowSec < l.windowStart) return 'upcoming'
      if (nowSec < l.windowEnd) return 'live'
      return 'awaiting_close'
  }
}

export function bucketOf(p: Phase): Bucket {
  return p === 'live' ? 'live' : p === 'upcoming' ? 'upcoming' : 'ended'
}

export const PHASE_PILL: Record<Phase, { label: string; tone: 'ink' | 'neutral' | 'up' | 'warn' }> = {
  upcoming: { label: 'Upcoming', tone: 'neutral' },
  live: { label: 'Live', tone: 'ink' },
  awaiting_close: { label: 'Window ended', tone: 'neutral' },
  closed: { label: 'Closed', tone: 'neutral' },
  pool_open: { label: 'Pool open', tone: 'up' },
  failed: { label: 'Refunding', tone: 'warn' },
}

/** Seconds to count down to (window start or end), or null when nothing is pending. */
export function countdownTarget(l: Pick<Launch, 'state' | 'windowStart' | 'windowEnd'>, nowSec: bigint): { label: string; at: bigint } | null {
  const p = phaseOf(l, nowSec)
  if (p === 'upcoming') return { label: 'Starts in', at: l.windowStart }
  if (p === 'live') return { label: 'Window closes in', at: l.windowEnd }
  return null
}

// ------------------------------------------------------------------ amounts

const pow10 = (d: number) => 10n ** BigInt(d)

/** Exact coin amount from base units: grouping, up to `maxDecimals` (trailing zeros trimmed). */
export function formatCoins(base: bigint, decimals: number, maxDecimals = 4): string {
  const neg = base < 0n
  const a = neg ? -base : base
  const whole = a / pow10(decimals)
  const frac = (a % pow10(decimals)).toString().padStart(decimals, '0').slice(0, maxDecimals).replace(/0+$/, '')
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${neg ? '−' : ''}${w}${frac ? `.${frac}` : ''}`
}

/** Price of one whole coin in SOL (display only; exact maths stays in lamports). */
export function priceSolPerCoin(l: Pick<Launch, 'priceNum' | 'priceDen' | 'coinDecimals'>): number {
  const lamportsPerCoinTimes1e9 = (l.priceNum * pow10(l.coinDecimals) * 1_000_000_000n) / l.priceDen
  return Number(lamportsPerCoinTimes1e9) / 1e18
}

/** SOL with enough significant digits for tiny prices: 0.000012 SOL, 1.5 SOL. */
export function formatSolAmount(sol: number): string {
  if (!Number.isFinite(sol)) return '--'
  if (sol === 0) return '0 SOL'
  if (sol >= 1) return `${sol.toFixed(4).replace(/\.?0+$/, '')} SOL`
  return `${Number(sol.toPrecision(4))} SOL`
}

export function lamportsToSol(l: bigint): number {
  return Number(l) / 1e9
}

// ------------------------------------------------------------------ fill and split

export interface Fill {
  demand: bigint
  /** demand / coins_for_sale, as a percentage (can exceed 100). */
  pct: number
  /** "1.42x" when oversubscribed, "64%" otherwise. */
  label: string
  oversubscribed: boolean
}

export function fillOf(l: Pick<Launch, 'perPhoneCap' | 'coinsForSale' | 'commitBuckets'>): Fill {
  const demand = totalDemand(l.perPhoneCap, l.commitBuckets)
  const pct = l.coinsForSale === 0n ? 0 : Number((demand * 10_000n) / l.coinsForSale) / 100
  const over = demand > l.coinsForSale
  return { demand, pct, oversubscribed: over, label: over ? `${(pct / 100).toFixed(2)}x` : `${Math.floor(pct)}%` }
}

export function maxSharePct(l: Pick<Launch, 'perPhoneCap' | 'coinsForSale'>): number {
  return maxSharePerPhonePct(l.perPhoneCap, l.coinsForSale)
}

export interface EqualShareNow {
  outcome: SplitOutcome
  /** Coins a capped phone would get if the window closed now (null when nobody is capped). */
  perCappedPhone: bigint | null
  costPerCappedPhone: bigint | null
}

/** The equal split if the window closed now, from the real on-chain buckets. */
export function equalShareNow(l: Pick<Launch, 'perPhoneCap' | 'coinsForSale' | 'commitBuckets' | 'priceNum' | 'priceDen'>): EqualShareNow {
  const outcome = computeSplit(l.perPhoneCap, l.coinsForSale, l.commitBuckets)
  if (!outcome.oversubscribed) return { outcome, perCappedPhone: null, costPerCappedPhone: null }
  return { outcome, perCappedPhone: outcome.capStar, costPerCappedPhone: costLamports(outcome.capStar, l.priceNum, l.priceDen) }
}

/** The settled outcome stored by close_window (only meaningful after the window closed). */
export function storedOutcome(l: Launch): SplitOutcome {
  return { oversubscribed: l.oversubscribed, boundary: l.boundary, capStar: l.capStar, allocated: l.totalAllocatedCoins, leftover: l.leftoverCoins }
}

// ------------------------------------------------------------------ a buyer's position

export interface Position {
  level: number
  committed: bigint
  deposit: bigint
  /** Coins allocated: projected while live, final once closed. 0 if the launch failed. */
  allocation: bigint
  final: boolean
  /** SOL still owed back to the buyer (excess refund, or the full deposit if failed). */
  refundOwed: bigint
  vested: bigint
  claimable: bigint
}

export function positionOf(l: Launch, r: CommitRecord, nowSec: bigint): Position {
  const committed = levelAmount(l.perPhoneCap, r.level)
  if (l.state === 'Failed') {
    return {
      level: r.level,
      committed,
      deposit: r.depositLamports,
      allocation: 0n,
      final: true,
      refundOwed: r.depositLamports - r.refundedLamports,
      vested: 0n,
      claimable: 0n,
    }
  }
  const final = l.state === 'Closed' || l.state === 'PoolOpen'
  const outcome = final ? storedOutcome(l) : computeSplit(l.perPhoneCap, l.coinsForSale, l.commitBuckets)
  const alloc = allocation(outcome, committed)
  const refund = refundLamports(r.depositLamports, costLamports(alloc, l.priceNum, l.priceDen))
  const vested = l.state === 'PoolOpen' ? vestedAmount(alloc, l.tgeUnlockBps, l.vestingDurationSecs, l.poolOpenedAt, nowSec) : 0n
  return {
    level: r.level,
    committed,
    deposit: r.depositLamports,
    allocation: alloc,
    final,
    refundOwed: r.refundClaimed ? 0n : refund,
    vested,
    claimable: vested > r.tokensClaimed ? vested - r.tokensClaimed : 0n,
  }
}

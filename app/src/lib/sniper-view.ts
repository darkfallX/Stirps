// Pure view model for the Sniper Board and the coin tracker. No React Native
// imports (tested with Node). Honesty rule: we say what the
// trades show, "bought in the launch block", never who the buyers were.
import type { SniperReceipt, TokenInfo } from './api.ts'
import { formatCount, formatPct } from './format.ts'

export type SniperFilter = 'newest' | 'launch_block' | 'top3' | 'graduated'

const clamp = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0)
const byDesc = (a: number | null, b: number | null) => {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return b - a
}
const newest = (r: SniperReceipt) => r.poolCreatedAt ?? r.analyzedAt ?? null

/** Launch pools only (migration pools are not a launch's first minute), sorted or filtered. */
export function sortReceipts(receipts: readonly SniperReceipt[], filter: SniperFilter): SniperReceipt[] {
  const list = receipts.filter((r) => r.poolKind !== 'migration')
  switch (filter) {
    case 'newest':
      return [...list].sort((a, b) => byDesc(newest(a), newest(b)))
    case 'launch_block':
      return list
        .filter((r) => r.reachedFirstTrade)
        .sort((a, b) => byDesc(a.firstBlock?.sharePct ?? null, b.firstBlock?.sharePct ?? null))
    case 'top3':
      return list
        .filter((r) => r.reachedFirstTrade)
        .sort((a, b) => byDesc(a.first60s.top3SharePct, b.first60s.top3SharePct))
    case 'graduated':
      return list.filter((r) => r.graduated === true).sort((a, b) => byDesc(newest(a), newest(b)))
  }
}

export interface SpeedBar {
  /** False when the first trade was not reached or no slice is known: draw nothing, invent nothing. */
  known: boolean
  launchBlockPct: number
  first2sAdditionalPct: number
  restOfMinutePct: number
}

/**
 * Three non-overlapping widths of the first minute's buy volume: the launch
 * block, the rest of the first 2 seconds, the rest of the minute. The block
 * is inside the first 2 s, which is inside the minute, so each later width is
 * what the earlier one doesn't already cover. Always sums to exactly 100.
 */
export function speedBarSegments(r: Pick<SniperReceipt, 'reachedFirstTrade' | 'firstBlock' | 'first2s'>): SpeedBar {
  const block = r.firstBlock?.sharePct ?? null
  const two = r.first2s?.sharePct ?? null
  if (!r.reachedFirstTrade || (block === null && two === null))
    return { known: false, launchBlockPct: 0, first2sAdditionalPct: 0, restOfMinutePct: 0 }
  const b = clamp(block ?? 0)
  const f = Math.max(b, clamp(two ?? b))
  return { known: true, launchBlockPct: b, first2sAdditionalPct: f - b, restOfMinutePct: 100 - f }
}

/** "15.0% bought in the launch block · 46.8% top 3 wallets · 58 buyers" (known parts only). */
export function speedBarCaption(r: SniperReceipt): string | null {
  if (!r.reachedFirstTrade) return null
  const parts: string[] = []
  if (r.firstBlock?.sharePct != null)
    parts.push(`${formatPct(r.firstBlock.sharePct, { decimals: 1 })} bought in the launch block`)
  if (r.first60s.top3SharePct != null)
    parts.push(`${formatPct(r.first60s.top3SharePct, { decimals: 1 })} top 3 wallets`)
  if (r.first60s.uniqueBuyers != null) parts.push(`${formatCount(r.first60s.uniqueBuyers)} buyers`)
  return parts.length ? parts.join(' · ') : null
}

/** What a Stirps launch guarantees by construction, for the same columns. */
export function stirpsCeilingComparison(perPhoneCapPct: number | null): string[] {
  return [
    '0% launch-block advantage',
    'One fixed price for the whole window',
    perPhoneCapPct !== null && Number.isFinite(perPhoneCapPct)
      ? `Max ${formatPct(perPhoneCapPct, { decimals: 2 })} per phone · equal split`
      : 'Equal split per phone',
  ]
}

/** Signed change with a true minus; tone `up` above zero, `ink` otherwise (never red for a price). */
export function changeTone(pct: number | null): { text: string; tone: 'up' | 'ink' | 'none' } {
  if (pct === null || !Number.isFinite(pct)) return { text: '--', tone: 'none' }
  return { text: formatPct(pct, { signed: true, decimals: 1 }), tone: pct > 0 ? 'up' : 'ink' }
}

// ------------------------------------------------------------------ coin tracker

const BUCKETS: [string, string][] = [
  ['top_10', 'Top 10'],
  ['11_20', '11 to 20'],
  ['21_40', '21 to 40'],
  ['rest', 'Rest'],
]

/** CoinGecko's holder distribution (`top_10, 11_20, 21_40, rest`, strings or numbers). Null if none parse. */
export function holderBuckets(distributionPct: unknown): { key: string; label: string; pct: number }[] | null {
  if (!distributionPct || typeof distributionPct !== 'object') return null
  const d = distributionPct as Record<string, unknown>
  const out = BUCKETS.flatMap(([key, label]) => {
    const v = typeof d[key] === 'string' ? Number(d[key]) : d[key]
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? [{ key, label, pct: Math.min(100, v) }] : []
  })
  return out.length ? out : null
}

/** Revoked when CoinGecko reports no authority. Null when it didn't say. */
export function authorityStatus(
  info: Pick<TokenInfo, 'mintAuthority' | 'freezeAuthority'>,
  which: 'mint' | 'freeze',
): 'Revoked' | 'Active' | null {
  const v = which === 'mint' ? info.mintAuthority : info.freezeAuthority
  if (v === null || v === undefined) return null
  return v === '' || v === 'no' || v === 'null' ? 'Revoked' : 'Active'
}

/** Hourly closes, oldest first, finite only. */
export function sparkValues(ohlcv: TokenInfo['ohlcvHourly']): number[] {
  if (!ohlcv) return []
  return [...ohlcv]
    .sort((a, b) => a.t - b.t)
    .map((p) => p.c)
    .filter((c): c is number => typeof c === 'number' && Number.isFinite(c))
}

export interface SparkGeometry {
  segments: { x: number; y: number; length: number; angleDeg: number }[]
  end: { x: number; y: number } | null
}

/**
 * A polyline as rotated straight segments (no SVG needed). Each segment is
 * described by its centre, length and angle; the end dot sits on the last
 * point. Flat series draw a level line through the middle.
 */
export function sparkGeometry(values: readonly number[], width: number, height: number, pad = 3): SparkGeometry {
  if (values.length < 2 || width <= 0 || height <= 0) return { segments: [], end: null }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min
  const w = width - pad * 2
  const h = height - pad * 2
  const pts = values.map((v, i) => ({
    x: pad + (i / (values.length - 1)) * w,
    y: pad + (span === 0 ? h / 2 : (1 - (v - min) / span) * h),
  }))
  const segments = pts.slice(1).map((p, i) => {
    const a = pts[i] as { x: number; y: number }
    const dx = p.x - a.x
    const dy = p.y - a.y
    return {
      x: (a.x + p.x) / 2,
      y: (a.y + p.y) / 2,
      length: Math.hypot(dx, dy),
      angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
    }
  })
  return { segments, end: pts[pts.length - 1] ?? null }
}

/** "1 buy", "2 buys", "1,204 wallets"; "--" when unknown. */
export function countNoun(n: number | null | undefined, one: string, many: string): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return `-- ${many}`
  return `${formatCount(n)} ${n === 1 ? one : many}`
}

const DEX_NAMES: Record<string, string> = {
  pumpswap: 'PumpSwap',
  'pump-fun': 'Pump.fun',
  'raydium-launchlab': 'LaunchLab',
  'raydium-cpmm': 'Raydium',
  raydium: 'Raydium',
  meteora: 'Meteora',
  'meteora-damm-v2': 'Meteora',
  orca: 'Orca',
}

/** A readable venue name from CoinGecko's dex id ("pumpswap" to "PumpSwap"); null when unknown. */
export function dexLabel(dex: string | null | undefined): string | null {
  if (!dex) return null
  const k = dex.toLowerCase()
  if (DEX_NAMES[k]) return DEX_NAMES[k] as string
  return k
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ')
}

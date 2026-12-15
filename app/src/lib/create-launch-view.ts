// CoinGecko comparables for pricing a new launch. Pure; tested with Node.
// Medians of what CoinGecko reports, never filled in: no data gives null.
import type { ComparablePool } from './api.ts'

export interface ComparablesSummary {
  count: number
  medianFdvUsd: number | null
  medianLiquidityUsd: number | null
  medianVolume24hUsd: number | null
  /** Up to 5 pools to show, newest launches first. */
  sample: ComparablePool[]
}

export function median(values: readonly (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? (v[m] as number) : ((v[m - 1] as number) + (v[m] as number)) / 2
}

export function summarizeComparables(pools: readonly ComparablePool[]): ComparablesSummary {
  const seen = new Set<string>()
  const unique = pools.filter((p) => {
    const k = p.address ?? `${p.baseToken}:${p.dex}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const created = (p: ComparablePool) => (p.createdAt ? Date.parse(p.createdAt) || 0 : 0)
  const sample = [...unique]
    .sort((a, b) => (a.source === b.source ? created(b) - created(a) : a.source === 'new' ? -1 : 1))
    .slice(0, 5)
  return {
    count: unique.length,
    medianFdvUsd: median(unique.map((p) => p.fdvUsd)),
    medianLiquidityUsd: median(unique.map((p) => p.liquidityUsd)),
    medianVolume24hUsd: median(unique.map((p) => p.volume24hUsd)),
    sample,
  }
}

/** Fully diluted value at the launch price: every coin that will exist times the price. */
export function impliedFdvUsd(
  totalSupplyWhole: number | null,
  priceSolPerCoin: number | null,
  solUsd: number | null,
): number | null {
  if (totalSupplyWhole === null || priceSolPerCoin === null || solUsd === null) return null
  const v = totalSupplyWhole * priceSolPerCoin * solUsd
  return Number.isFinite(v) && v > 0 ? v : null
}

/** One plain line comparing the launch FDV with the comparable median. */
export function fdvComparison(implied: number | null, medianFdv: number | null): string | null {
  if (implied === null || medianFdv === null || medianFdv <= 0) return null
  const r = implied / medianFdv
  if (r >= 1.05) return `${r >= 10 ? Math.round(r) : r.toFixed(1)}× the median recent Solana launch`
  if (r <= 0.95) return `${r < 0.01 ? '<1' : Math.round(r * 100)}% of the median recent Solana launch`
  return 'About the same as the median recent Solana launch'
}

// What the Android home-screen widget shows. Pure (tested with Node); the
// native side (modules/stirps-widget) only renders this payload.
import { formatSolAmount, phaseOf, priceSolPerCoin } from '../solana/launch-view.ts'
import type { Launch, MintMeta } from '../solana/stirps.ts'

export interface WidgetPayload {
  hasLaunch: boolean
  title: string
  symbol: string | null
  /** "Live · closes in" or "Upcoming · opens in"; the empty state's second line otherwise. */
  statusLabel: string
  /** Unix seconds the countdown runs to; null when there is nothing to count to. */
  targetUnixSec: number | null
  launchAddress: string | null
  priceLabel: string | null
  /** "12 phones committed", the one live figure worth a glance. */
  detailLabel: string | null
  updatedAt: number
}

export interface WidgetLaunch {
  address: string
  launch: Launch
  meta: MintMeta | null
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

/**
 * Live launches come first, the one closing soonest; otherwise the upcoming
 * launch opening soonest; otherwise an honest empty state. Ended launches
 * are never featured: a countdown to the past means nothing.
 */
export function pickWidgetLaunch(launches: readonly WidgetLaunch[], nowSec: bigint): WidgetPayload {
  const live = launches
    .filter((l) => phaseOf(l.launch, nowSec) === 'live')
    .sort((a, b) => Number(a.launch.windowEnd - b.launch.windowEnd))
  const upcoming = launches
    .filter((l) => phaseOf(l.launch, nowSec) === 'upcoming')
    .sort((a, b) => Number(a.launch.windowStart - b.launch.windowStart))
  const pick = live[0] ?? upcoming[0]
  if (!pick) {
    return {
      hasLaunch: false,
      title: 'No launches yet',
      symbol: null,
      statusLabel: 'Tap to open Stirps',
      targetUnixSec: null,
      launchAddress: null,
      priceLabel: null,
      detailLabel: null,
      updatedAt: Number(nowSec),
    }
  }
  const isLive = pick === live[0]
  const n = pick.launch.totalParticipants
  return {
    hasLaunch: true,
    title: pick.meta?.name ?? short(pick.launch.coinMint),
    symbol: pick.meta?.symbol ?? null,
    statusLabel: isLive ? 'Live · closes in' : 'Upcoming · opens in',
    targetUnixSec: Number(isLive ? pick.launch.windowEnd : pick.launch.windowStart),
    launchAddress: pick.address,
    priceLabel: `${formatSolAmount(priceSolPerCoin(pick.launch))} per coin`,
    detailLabel: isLive
      ? `${n.toLocaleString('en-US')} ${n === 1 ? 'phone' : 'phones'} committed`
      : 'One price for every phone',
    updatedAt: Number(nowSec),
  }
}

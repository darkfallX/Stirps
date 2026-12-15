import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Animated, Easing, StyleSheet, Text, View } from 'react-native'
import { formatDuration, formatPct, formatUsd, truncateAddress } from '../lib/format'
import {
  countdownTarget,
  fillOf,
  formatSolAmount,
  maxSharePct,
  PHASE_PILL,
  phaseOf,
  priceSolPerCoin,
} from '../solana/launch-view'
import type { Launch, MintMeta } from '../solana/stirps'
import { useReducedMotion } from '../theme/motion'
import { color, motion, radius, space, type } from '../theme/tokens'
import { LivePulseDot } from './ui/LivePulseDot'
import { PressableScale } from './ui/PressableScale'
import { Card, Pill, Skeleton } from './ui/primitives'

export function coinTitle(meta: MintMeta | null, mint: string) {
  return {
    name: meta?.name ?? `Coin ${truncateAddress(mint, 4, 4)}`,
    symbol: meta?.symbol ?? null,
  }
}

/** Fill grows from the left (scaleX on the native driver); instant under reduced motion. */
export function FillBar({ pct }: { pct: number }) {
  const w = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0))
  const reduced = useReducedMotion()
  const [scale] = useState(() => new Animated.Value(w / 100))
  useEffect(() => {
    if (reduced) {
      scale.setValue(w / 100)
      return
    }
    const a = Animated.timing(scale, {
      toValue: w / 100,
      duration: motion.slow,
      easing: Easing.bezier(0.2, 0.7, 0.2, 1),
      useNativeDriver: true,
    })
    a.start()
    return () => a.stop()
  }, [w, reduced, scale])
  return (
    <View
      style={styles.track}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(w) }}
    >
      <Animated.View
        style={[styles.fill, { width: '100%', transformOrigin: 'left', transform: [{ scaleX: scale }] }]}
      />
    </View>
  )
}

export function LaunchCard({
  address,
  launch,
  meta,
  nowMs,
  solUsd,
}: {
  address: string
  launch: Launch
  meta: MintMeta | null
  nowMs: number
  solUsd: number | null
}) {
  const router = useRouter()
  const nowSec = BigInt(Math.floor(nowMs / 1000))
  const phase = phaseOf(launch, nowSec)
  const pill = PHASE_PILL[phase]
  const { name, symbol } = coinTitle(meta, launch.coinMint)
  const sol = priceSolPerCoin(launch)
  const fill = fillOf(launch)
  const cd = countdownTarget(launch, nowSec)
  const countdown = cd
    ? `${cd.label} ${formatDuration(Number(cd.at - nowSec) * 1000)}`
    : phase === 'awaiting_close'
      ? 'Window ended'
      : 'Ended'

  return (
    <PressableScale
      onPress={() => router.push({ pathname: '/launch/[address]', params: { address } })}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${pill.label}, ${countdown}`}
    >
      <Card>
        <View style={styles.head}>
          <View style={{ flex: 1 }}>
            <Text style={type.cardTitle} numberOfLines={1}>
              {name}
            </Text>
            {symbol ? <Text style={[type.small, { fontFamily: 'JetBrainsMono_500Medium' }]}>{symbol}</Text> : null}
          </View>
          <View style={styles.pillRow}>
            {phase === 'live' ? <LivePulseDot /> : null}
            <Pill label={pill.label} tone={pill.tone} />
          </View>
        </View>

        <View style={styles.hero}>
          <View>
            <Text style={type.label}>Fixed price</Text>
            <Text style={type.amountLarge}>{formatSolAmount(sol)}</Text>
            <Text style={type.small}>{solUsd !== null ? formatUsd(sol * solUsd) : '--'} per coin</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={type.label}>{cd ? cd.label : 'Window'}</Text>
            <Text style={type.amount}>
              {cd ? formatDuration(Number(cd.at - nowSec) * 1000) : phase === 'awaiting_close' ? 'Ended' : pill.label}
            </Text>
          </View>
        </View>

        <FillBar pct={fill.pct} />
        <View style={styles.stats}>
          <Text style={type.mono}>{launch.totalParticipants.toLocaleString('en-US')} phones</Text>
          <Text style={type.mono}>{fill.label} filled</Text>
          <Text style={type.mono}>max {formatPct(maxSharePct(launch), { decimals: 2 })} / phone</Text>
        </View>
        {fill.oversubscribed && (phase === 'live' || phase === 'awaiting_close') ? (
          <Text style={[type.small, { color: color.ink, marginTop: space.xs }]}>
            Oversubscribed · equal split active
          </Text>
        ) : null}
      </Card>
    </PressableScale>
  )
}

/** Exact-shape placeholder for a LaunchCard. */
export function LaunchCardSkeleton() {
  return (
    <Card>
      <View style={styles.head}>
        <Skeleton width={140} height={16} />
        <Skeleton width={56} height={20} radius={radius.pill} />
      </View>
      <View style={styles.hero}>
        <View>
          <Skeleton width={70} height={12} />
          <Skeleton width={120} height={24} style={{ marginTop: space.xs }} />
        </View>
        <Skeleton width={90} height={28} />
      </View>
      <Skeleton width={'100%'} height={6} radius={3} />
      <Skeleton width={'80%'} height={12} style={{ marginTop: space.sm }} />
    </Card>
  )
}

const styles = StyleSheet.create({
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  hero: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginVertical: space.md },
  track: { height: 6, borderRadius: 3, backgroundColor: color.bgWash, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: color.ink },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.sm, gap: space.sm },
})

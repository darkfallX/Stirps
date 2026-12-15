import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { LaunchCard, LaunchCardSkeleton } from '../../components/LaunchCard'
import { Screen } from '../../components/ui/Screen'
import { Segmented } from '../../components/ui/Segmented'
import { StirpsStrip } from '../../components/StirpsStrip'
import { LivePulseDot } from '../../components/ui/LivePulseDot'
import { PressableScale } from '../../components/ui/PressableScale'
import { Button, Card, ErrorCard, Pill } from '../../components/ui/primitives'
import { errorMessage } from '../../lib/api'
import { formatUsd } from '../../lib/format'
import { type Bucket, bucketOf, phaseOf } from '../../solana/launch-view'
import { useLaunchesQuery } from '../../state/launches'
import { usePrices } from '../../state/queries'
import { useSession } from '../../state/session'
import { useNow } from '../../theme/motion'
import { color, radius, space, type } from '../../theme/tokens'

const MODE_PILL = {
  seeker: { label: 'Seeker verified', tone: 'ink' },
  judge: { label: 'Judge pass', tone: 'neutral' },
  watch: { label: 'Watch mode', tone: 'neutral' },
} as const

type LaunchItem = NonNullable<ReturnType<typeof useLaunchesQuery>['data']>[number]

const EMPTY: Record<Bucket, string> = {
  live: 'No live launches yet',
  upcoming: 'No upcoming launches',
  ended: 'No ended launches',
}

export default function LaunchesScreen() {
  const router = useRouter()
  const { mode } = useSession()
  const launches = useLaunchesQuery()
  const prices = usePrices()
  const now = useNow(1000)
  const [tab, setTab] = useState<Bucket>('live')
  const nowSec = BigInt(Math.floor(now / 1000))
  const solUsd = prices.data?.sol.usd ?? null

  const grouped = useMemo(() => {
    const g: Record<Bucket, LaunchItem[]> = { live: [], upcoming: [], ended: [] }
    for (const l of launches.data ?? []) g[bucketOf(phaseOf(l.launch, nowSec))].push(l)
    // Soonest deadline first for live/upcoming; most recent window first for ended.
    g.live.sort((a, b) => Number(a.launch.windowEnd - b.launch.windowEnd))
    g.upcoming.sort((a, b) => Number(a.launch.windowStart - b.launch.windowStart))
    g.ended.sort((a, b) => Number(b.launch.windowEnd - a.launch.windowEnd))
    return g
  }, [launches.data, nowSec])

  const pill = MODE_PILL[mode]
  const list = grouped[tab]

  return (
    <Screen
      kicker="Stirps"
      title="Launches"
      showJudgeChip={false}
      right={
        <Pressable
          onPress={() => router.navigate('/profile')}
          accessibilityRole="button"
          accessibilityLabel={`${pill.label}. Open Profile`}
          hitSlop={8}
        >
          <Pill label={pill.label} tone={pill.tone} />
        </Pressable>
      }
      refreshing={launches.isRefetching}
      onRefresh={() => {
        void launches.refetch()
        void prices.refetch()
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        {prices.data && !prices.isError ? <LivePulseDot /> : null}
        <Pill label={`SOL ${prices.isError ? '--' : formatUsd(solUsd)}`} tone="neutral" />
        {prices.isError ? <Text style={type.small}>Prices offline</Text> : null}
      </View>

      <StirpsStrip />
      {mode === 'watch' ? (
        <PressableScale
          onPress={() => router.navigate('/profile')}
          accessibilityRole="button"
          accessibilityLabel="Testing without a Seeker? Open Profile to enter a devnet judge code"
        >
          <View style={styles.hint}>
            <View style={{ flex: 1 }}>
              <Text style={type.body}>Testing without a Seeker?</Text>
              <Text style={[type.small, { marginTop: 2 }]}>Enter a devnet judge code in Profile to commit.</Text>
            </View>
            <Text style={[type.pill, { color: color.ink }]}>Profile</Text>
          </View>
        </PressableScale>
      ) : null}

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { key: 'live', label: 'Live', count: launches.data ? grouped.live.length : undefined },
          { key: 'upcoming', label: 'Upcoming', count: launches.data ? grouped.upcoming.length : undefined },
          { key: 'ended', label: 'Ended', count: launches.data ? grouped.ended.length : undefined },
        ]}
      />

      {launches.isPending ? (
        <>
          <LaunchCardSkeleton />
          <LaunchCardSkeleton />
        </>
      ) : launches.isError ? (
        <ErrorCard
          title="Could not read launches from Solana"
          message={errorMessage(launches.error)}
          onRetry={() => void launches.refetch()}
        />
      ) : list.length === 0 ? (
        <Card>
          <Text style={type.body}>{EMPTY[tab]}</Text>
          <Button
            label="Open Sniper Board"
            onPress={() => router.navigate('/sniper')}
            style={{ marginTop: space.md }}
          />
          <Button
            label="Create a launch"
            variant="outline"
            onPress={() => router.navigate('/create')}
            style={{ marginTop: space.sm }}
          />
        </Card>
      ) : (
        list.map((l) => (
          <LaunchCard key={l.address} address={l.address} launch={l.launch} meta={l.meta} nowMs={now} solUsd={solUsd} />
        ))
      )}

      <Text style={[type.small, { textAlign: 'center' }]}>
        {prices.data?.attribution ?? 'Data by CoinGecko API'} · Solana devnet
      </Text>
    </Screen>
  )
}

const styles = StyleSheet.create({
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: 14,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
})

import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SpeedBar, SpeedBarLegend } from '../../components/SpeedBar'
import { StatTile, StatTiles, StatTilesSkeleton } from '../../components/StatTile'
import { PressableScale } from '../../components/ui/PressableScale'
import { Segmented } from '../../components/ui/Segmented'
import { Screen } from '../../components/ui/Screen'
import { Card, EmptyState, ErrorCard, Pill, Skeleton } from '../../components/ui/primitives'
import { ApiError, errorMessage, type SniperReceipt } from '../../lib/api'
import { formatAgo, formatCount, formatPct, truncateAddress } from '../../lib/format'
import { changeTone, dexLabel, type SniperFilter, sortReceipts } from '../../lib/sniper-view'
import { useRefreshSniperBoard, useSniperBoard } from '../../state/queries'
import { useNow } from '../../theme/motion'
import { color, radius, space, type } from '../../theme/tokens'

const FILTERS: { key: SniperFilter; label: string }[] = [
  { key: 'newest', label: 'Newest' },
  { key: 'launch_block', label: 'Block 0' },
  { key: 'top3', label: 'Top 3' },
  { key: 'graduated', label: 'Graduated' },
]

export default function SniperScreen() {
  const q = useSniperBoard()
  const refresh = useRefreshSniperBoard()
  const now = useNow()
  const [filter, setFilter] = useState<SniperFilter>('newest')

  const refreshNote = refresh.isPending
    ? 'Starting a scan...'
    : refresh.isError
      ? refresh.error instanceof ApiError && refresh.error.status === 429
        ? 'One scan every 30 seconds. Try again shortly.'
        : errorMessage(refresh.error)
      : refresh.isSuccess
        ? 'Scan started. New launches appear here within a minute or two.'
        : null

  const refreshButton = (
    <Pressable
      onPress={() => refresh.mutate()}
      disabled={refresh.isPending}
      accessibilityRole="button"
      accessibilityLabel="Scan new Solana launches now"
      hitSlop={8}
      style={[styles.refresh, refresh.isPending && { opacity: 0.5 }]}
    >
      <Text style={[type.pill, { color: color.ink }]}>Refresh</Text>
    </Pressable>
  )

  const list = q.data ? sortReceipts(q.data.receipts, filter) : []
  const anyLaunch = q.data ? q.data.receipts.some((r) => r.poolKind !== 'migration') : false

  return (
    <Screen
      kicker="Live launches on Solana"
      kickerLive={!!q.data}
      title="Sniper Board"
      right={refreshButton}
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
    >
      {refreshNote ? <Text style={type.small}>{refreshNote}</Text> : null}
      {q.isPending ? (
        <>
          <StatTilesSkeleton />
          <Skeleton width={'100%'} height={44} radius={radius.tile} />
          {[0, 1, 2].map((i) => (
            <ReceiptSkeleton key={i} />
          ))}
        </>
      ) : q.isError ? (
        <ErrorCard
          title="The Sniper Board is unavailable"
          message={`${errorMessage(q.error)} Check the server in Profile.`}
          onRetry={() => void q.refetch()}
        />
      ) : !anyLaunch ? (
        <EmptyState
          title="No launches analysed yet"
          line="The server reads new Solana launches and keeps a launch once it has paged back to its very first trade."
          actionLabel={refresh.isPending ? 'Starting...' : 'Scan live Solana launches'}
          onAction={() => refresh.mutate()}
        />
      ) : (
        <>
          <StatTiles>
            <StatTile
              label="Launch block"
              value={formatPct(q.data.summary.medianFirstBlockSharePct, { decimals: 1 })}
              sub="median share"
            />
            <StatTile
              label="First 2 s"
              value={formatPct(q.data.summary.medianFirst2sSharePct, { decimals: 1 })}
              sub="median share"
            />
            <StatTile
              label="Top 3 wallets"
              value={formatPct(q.data.summary.medianTop3SharePct, { decimals: 1 })}
              sub="first minute"
            />
          </StatTiles>
          <View
            style={styles.strip}
            accessible
            accessibilityLabel="Stirps on Seeker: zero speed edge, one fixed price, equal split"
          >
            <Text style={[type.pill, { color: color.onInk }]}>Stirps on Seeker</Text>
            <Text style={[type.body, { color: color.onInk, marginTop: 2 }]}>
              0% speed edge · one fixed price · equal split
            </Text>
          </View>

          <Segmented options={FILTERS} value={filter} onChange={setFilter} />
          <SpeedBarLegend compact right={`${formatCount(q.data.summary.completeReceipts)} launches`} />
          {list.length === 0 ? (
            <Card>
              <Text style={type.label}>
                {filter === 'graduated'
                  ? 'No graduated launches on the board yet.'
                  : 'No launches with a reached first trade yet.'}
              </Text>
            </Card>
          ) : (
            list.map((r) => <ReceiptCard key={r.pool} r={r} nowMs={now} />)
          )}

          <Text style={[type.small, { color: color.grey }]}>
            {q.data.attribution} · updated {formatAgo(q.data.lastPollAt ?? q.data.fetchedAt, now)}
          </Text>
        </>
      )}
    </Screen>
  )
}

/**
 * Four rows, built to be scanned: name and change; venue and age; the speed
 * bar; launch-block and top-3 shares. Everything else lives on the receipt.
 */
function ReceiptCard({ r, nowMs }: { r: SniperReceipt; nowMs: number }) {
  const router = useRouter()
  const title = r.name ?? (r.baseToken ? truncateAddress(r.baseToken, 4, 4) : truncateAddress(r.pool, 4, 4))
  const ch = changeTone(r.changeSinceFirstTradePct)
  const meta = [dexLabel(r.dex), r.poolCreatedAt ? formatAgo(r.poolCreatedAt, nowMs) : null].filter(Boolean).join(' · ')
  return (
    <PressableScale
      onPress={() => router.push({ pathname: '/sniper/[pool]', params: { pool: r.pool } })}
      accessibilityRole="button"
      accessibilityLabel={`${title}, Sniper receipt`}
    >
      <Card>
        <View style={styles.row}>
          <Text style={[type.cardTitle, { flex: 1 }]} numberOfLines={1}>
            {title}
          </Text>
          {r.reachedFirstTrade && ch.text !== '--' ? (
            <Text style={[type.amount, { color: ch.tone === 'up' ? color.up : color.ink }]}>{ch.text}</Text>
          ) : null}
        </View>
        <View style={[styles.row, styles.meta]}>
          <Text style={[type.small, { flex: 1 }]} numberOfLines={1}>
            {meta}
          </Text>
          {r.graduated === true ? <Pill label="Graduated" tone="up" /> : null}
        </View>

        <SpeedBar receipt={r} caption={false} />

        {r.reachedFirstTrade ? (
          <View style={styles.stats}>
            <Text style={type.small} numberOfLines={1}>
              <Text style={type.amount}>{formatPct(r.firstBlock?.sharePct, { decimals: 1 })}</Text> launch block
            </Text>
            <Text style={type.small} numberOfLines={1}>
              <Text style={type.amount}>{formatPct(r.first60s.top3SharePct, { decimals: 1 })}</Text> top 3
            </Text>
          </View>
        ) : null}
      </Card>
    </PressableScale>
  )
}

function ReceiptSkeleton() {
  return (
    <Card>
      <View style={styles.row}>
        <Skeleton width={150} height={16} />
        <Skeleton width={48} height={16} />
      </View>
      <Skeleton width={110} height={12} style={{ marginTop: space.xs, marginBottom: space.md }} />
      <Skeleton width={'100%'} height={8} radius={4} />
      <View style={[styles.row, { marginTop: space.md }]}>
        <Skeleton width={110} height={14} />
        <Skeleton width={80} height={14} />
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  refresh: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  strip: { backgroundColor: color.ink, borderRadius: radius.tile, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  meta: { marginTop: 2, marginBottom: space.md, minHeight: 22 },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.md },
})

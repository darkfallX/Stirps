import { useLocalSearchParams, useRouter } from 'expo-router'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { AddressRow } from '../../components/AddressRow'
import { SpeedBar, SpeedBarLegend } from '../../components/SpeedBar'
import { StatTile, StatTiles, StatTilesSkeleton } from '../../components/StatTile'
import { Screen } from '../../components/ui/Screen'
import { Button, Card, Divider, ErrorCard, KeyValue, Pill, Skeleton } from '../../components/ui/primitives'
import { ApiError, errorMessage, type SniperReceipt, type TopBuyer } from '../../lib/api'
import { formatAgo, formatCount, formatPct, formatUsd, truncateAddress } from '../../lib/format'
import { changeTone, countNoun } from '../../lib/sniper-view'
import { explorerAddressUrl } from '../../solana/send'
import { isValidAddress } from '../../solana/stirps'
import { useSniperReceipt } from '../../state/queries'
import { useNow } from '../../theme/motion'
import { color, space, type } from '../../theme/tokens'

export default function SniperReceiptScreen() {
  const router = useRouter()
  const params = useLocalSearchParams<{ pool: string }>()
  const pool = typeof params.pool === 'string' && isValidAddress(params.pool) ? params.pool : null
  const q = useSniperReceipt(pool)
  const now = useNow()

  if (!pool) {
    return (
      <Screen title="Sniper receipt" topInset={false}>
        <ErrorCard
          title="This is not a pool address"
          message="The link is broken or incomplete."
          onRetry={() => router.back()}
          retryLabel="Back to the board"
        />
      </Screen>
    )
  }
  if (q.isPending) {
    return (
      <Screen title="Sniper receipt" topInset={false}>
        <Card>
          <Skeleton width={180} height={18} />
          <Skeleton width={'100%'} height={8} radius={4} style={{ marginTop: space.md }} />
          <Skeleton width={'70%'} height={12} style={{ marginTop: space.xs }} />
        </Card>
        <StatTilesSkeleton />
        <Card>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} width={'100%'} height={14} style={{ marginTop: i ? space.sm : 0 }} />
          ))}
        </Card>
      </Screen>
    )
  }
  if (q.isError) {
    const notFound = q.error instanceof ApiError && q.error.status === 404
    return (
      <Screen title="Sniper receipt" topInset={false}>
        <ErrorCard
          title={notFound ? 'Not on the Sniper Board' : 'Could not load this receipt'}
          message={
            notFound
              ? 'The server has not analysed this pool. It keeps launches once it has paged back to their first trade.'
              : errorMessage(q.error)
          }
          onRetry={notFound ? () => router.back() : () => void q.refetch()}
          retryLabel={notFound ? 'Back to the board' : 'Try again'}
        />
      </Screen>
    )
  }
  return (
    <ReceiptBody
      r={q.data.receipt}
      attribution={q.data.attribution}
      nowMs={now}
      refreshing={q.isRefetching}
      refetch={() => void q.refetch()}
    />
  )
}

function ReceiptBody({
  r,
  attribution,
  nowMs,
  refreshing,
  refetch,
}: {
  r: SniperReceipt
  attribution: string
  nowMs: number
  refreshing: boolean
  refetch: () => void
}) {
  const router = useRouter()
  const title = r.name ?? (r.baseToken ? truncateAddress(r.baseToken, 4, 4) : 'Unnamed coin')
  const ch = changeTone(r.changeSinceFirstTradePct)
  const fb = r.firstBlock
  return (
    <Screen
      title={title}
      kicker={r.symbol ?? 'Sniper receipt'}
      right={r.graduated === true ? <Pill label="Graduated" tone="up" /> : r.dex ? <Pill label={r.dex} /> : undefined}
      topInset={false}
      refreshing={refreshing}
      onRefresh={refetch}
    >
      <Card
        title="First minute of buying"
        right={r.poolCreatedAt ? <Text style={type.small}>opened {formatAgo(r.poolCreatedAt, nowMs)}</Text> : undefined}
      >
        <SpeedBar receipt={r} />
        <View style={{ marginTop: space.sm }}>
          <SpeedBarLegend />
        </View>
      </Card>

      {r.reachedFirstTrade ? (
        <StatTiles>
          <StatTile
            label="Launch block"
            value={formatPct(fb?.sharePct, { decimals: 1 })}
            sub="of first-minute volume"
          />
          <StatTile
            label="First 2 s"
            value={formatPct(r.first2s?.sharePct, { decimals: 1 })}
            sub="of first-minute volume"
          />
          <StatTile
            label="Top 3 wallets"
            value={formatPct(r.first60s.top3SharePct, { decimals: 1 })}
            sub="first minute"
          />
        </StatTiles>
      ) : null}

      <Card title="First 60 seconds">
        <KeyValue k="Buys" v={formatCount(r.first60s.buys)} />
        <KeyValue k="Unique wallets" v={formatCount(r.first60s.uniqueBuyers)} />
        <KeyValue k="Volume" v={formatUsd(r.first60s.volumeUsd)} />
        <KeyValue k="Launch block" v={fb ? `#${formatCount(fb.block)}` : '--'} />
        <KeyValue
          k="Launch block buys"
          v={fb ? `${countNoun(fb.buys, 'buy', 'buys')} · ${formatUsd(fb.volumeUsd)}` : '--'}
        />
        <KeyValue k="Launch block wallets" v={fb ? formatCount(fb.uniqueBuyers) : '--'} />
        <KeyValue k="Top wallet" v={formatPct(r.first60s.top1SharePct, { decimals: 1 })} />
        <KeyValue k="Top 10 wallets" v={formatPct(r.first60s.top10SharePct, { decimals: 1 })} />
        <KeyValue k="Graduated" v={r.graduated === true ? 'Yes' : r.graduated === false ? 'No' : '--'} mono={false} />
        {!r.reachedFirstTrade ? (
          <Text style={[type.small, { marginTop: space.xs }]}>First trade not reached: figures incomplete.</Text>
        ) : null}
      </Card>

      <Card title="Since the first trade">
        <KeyValue k="First-trade price" v={formatUsd(r.initialPriceUsd)} />
        <KeyValue k="Price now" v={formatUsd(r.currentPriceUsd)} />
        <View style={styles.kv}>
          <Text style={type.label}>Change</Text>
          <Text style={[type.amount, { color: ch.tone === 'up' ? color.up : color.ink }]}>{ch.text}</Text>
        </View>
        <KeyValue k="Liquidity" v={formatUsd(r.liquidityUsd)} />
        <KeyValue k="Volume 24h" v={formatUsd(r.volume24hUsd)} />
        <KeyValue k="Holders" v={formatCount(r.holders)} />
      </Card>

      <Card title="The same launch on Stirps">
        <View style={styles.cmpHead}>
          <Text style={[type.small, { flex: 1 }]} />
          <Text style={[type.pill, styles.cmpCol, { color: color.grey }]}>This launch</Text>
          <Text style={[type.pill, styles.cmpCol, { color: color.ink }]}>Stirps</Text>
        </View>
        <CmpRow k="Bought in the launch block" a={formatPct(fb?.sharePct, { decimals: 1 })} b="0%" />
        <CmpRow k="Bought in the first 2 s" a={formatPct(r.first2s?.sharePct, { decimals: 1 })} b="0%" />
        <CmpRow k="Top 3 wallets" a={formatPct(r.first60s.top3SharePct, { decimals: 1 })} b="3 equal shares" />
        <CmpRow k="Price paid" a="Rises with every buy" b="One fixed price" />
      </Card>

      <Card title="Top early buyers" right={<Text style={type.small}>first minute</Text>}>
        {r.topBuyers && r.topBuyers.length > 0 ? (
          r.topBuyers.slice(0, 10).map((b, i) => <BuyerRow key={b.wallet} rank={i + 1} b={b} />)
        ) : (
          <Text style={type.label}>No buyer list for this receipt.</Text>
        )}
      </Card>

      {r.baseToken ? (
        <Button
          label="View live coin data"
          onPress={() => router.push({ pathname: '/coin/[mint]', params: { mint: r.baseToken as string } })}
        />
      ) : null}
      <AddressRow label="Pool" address={r.pool} explorerUrl={explorerAddressUrl(r.pool, 'mainnet')} />
      <Text style={[type.small, { color: color.grey }]}>
        {attribution} · analysed {formatAgo(r.analyzedAt, nowMs)}
      </Text>
    </Screen>
  )
}

function CmpRow({ k, a, b }: { k: string; a: string; b: string }) {
  return (
    <View style={styles.cmpRow}>
      <Text style={[type.label, { flex: 1 }]}>{k}</Text>
      <Text style={[type.amount, styles.cmpCol, { color: color.grey }]} numberOfLines={2}>
        {a}
      </Text>
      <Text style={[type.amount, styles.cmpCol]} numberOfLines={2}>
        {b}
      </Text>
    </View>
  )
}

function BuyerRow({ rank, b }: { rank: number; b: TopBuyer }) {
  return (
    <View>
      {rank > 1 ? <Divider /> : null}
      <Pressable
        onPress={() => void Linking.openURL(explorerAddressUrl(b.wallet, 'mainnet'))}
        accessibilityRole="link"
        accessibilityLabel={`Buyer ${rank}, ${formatPct(b.sharePct, { decimals: 1 })} of first-minute volume, open on Solana Explorer`}
        style={styles.buyer}
      >
        <Text style={[type.amount, { width: 32, color: color.grey }]}>#{rank}</Text>
        <View style={{ flex: 1 }}>
          <Text style={type.amount}>{truncateAddress(b.wallet, 4, 4)}</Text>
          <Text style={type.small}>
            {countNoun(b.buys, 'buy', 'buys')} · {formatUsd(b.volumeUsd)}
          </Text>
        </View>
        <Text style={type.amount}>{formatPct(b.sharePct, { decimals: 1 })}</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  cmpHead: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  cmpRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: space.sm },
  cmpCol: { width: 92, textAlign: 'right' },
  buyer: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 },
})

import { StyleSheet, Text, View } from 'react-native'
import { StatTile, StatTiles, StatTilesSkeleton } from './StatTile'
import { Button, Card } from './ui/primitives'
import { errorMessage } from '../lib/api'
import { fdvComparison, summarizeComparables } from '../lib/create-launch-view'
import { formatAgo, formatUsd } from '../lib/format'
import { useComparables } from '../state/queries'
import { useNow } from '../theme/motion'
import { color, space, type } from '../theme/tokens'

/** Real recent Solana launches from CoinGecko next to the FDV the form implies. */
export function ComparablesCard({ impliedFdvUsd }: { impliedFdvUsd: number | null }) {
  const q = useComparables()
  const now = useNow()

  if (q.isPending) {
    return (
      <Card title="Price against real launches">
        <StatTilesSkeleton />
      </Card>
    )
  }
  if (q.isError) {
    return (
      <Card title="Price against real launches">
        <Text style={type.label}>
          Comparables are unavailable right now: {errorMessage(q.error)} You can still create a launch.
        </Text>
        <Button label="Try again" variant="outline" onPress={() => void q.refetch()} style={{ marginTop: space.md }} />
      </Card>
    )
  }
  const s = summarizeComparables(q.data.pools)
  const line = fdvComparison(impliedFdvUsd, s.medianFdvUsd)
  return (
    <Card title="Price against real launches" right={<Text style={type.small}>medians · {s.count} pools</Text>}>
      <StatTiles>
        <StatTile label="Median FDV" value={formatUsd(s.medianFdvUsd, { compact: true })} />
        <StatTile label="Liquidity" value={formatUsd(s.medianLiquidityUsd, { compact: true })} />
        <StatTile label="24h volume" value={formatUsd(s.medianVolume24hUsd, { compact: true })} />
      </StatTiles>
      <View style={styles.yours}>
        <Text style={type.label}>Your launch at this price</Text>
        <Text style={type.amountLarge}>{formatUsd(impliedFdvUsd, { compact: true })}</Text>
        <Text style={type.small}>
          {line ??
            (impliedFdvUsd === null ? 'Fill in supply and price to see your FDV' : 'No comparable FDV to compare with')}
        </Text>
      </View>
      <Text style={[type.small, { color: color.grey, marginTop: space.sm }]}>
        {q.data.attribution} · {q.data.stale ? 'cached · ' : ''}updated {formatAgo(q.data.fetchedAt, now)}
      </Text>
    </Card>
  )
}

const styles = StyleSheet.create({
  yours: {
    marginTop: space.md,
    padding: space.md,
    borderRadius: 14,
    backgroundColor: color.surfaceSubtle,
    borderWidth: 1,
    borderColor: color.line,
    gap: 2,
  },
})

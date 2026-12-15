import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { StatTile, StatTiles, StatTilesSkeleton } from './StatTile'
import { Button, Card, Divider } from './ui/primitives'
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
  const [open, setOpen] = useState(false)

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
      {s.sample.length > 0 ? (
        <Pressable
          onPress={() => setOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={8}
          style={{ marginTop: space.sm }}
        >
          <Text style={[type.body, { textDecorationLine: 'underline' }]}>
            {open ? 'Hide recent launches' : `Show ${s.sample.length} recent launches`}
          </Text>
        </Pressable>
      ) : null}
      {open
        ? s.sample.map((p, i) => (
            <View key={p.address ?? i}>
              {i > 0 ? <Divider /> : null}
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={type.body} numberOfLines={1}>
                    {p.name ?? 'Unnamed pool'}
                  </Text>
                  <Text style={type.small}>
                    {[p.dex, p.source === 'new' ? 'new' : 'trending'].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={type.amount}>FDV {formatUsd(p.fdvUsd, { compact: true })}</Text>
                  <Text style={type.small}>Liq {formatUsd(p.liquidityUsd, { compact: true })}</Text>
                </View>
              </View>
            </View>
          ))
        : null}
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
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 },
})

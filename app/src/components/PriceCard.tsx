import { Text, View } from 'react-native'
import { errorMessage } from '../lib/api'
import { formatAgo, formatPct, formatUsd } from '../lib/format'
import { usePrices } from '../state/queries'
import { useNow } from '../theme/motion'
import { color, space, type } from '../theme/tokens'
import { Card, ErrorCard, MonoValue, Pill, Skeleton } from './ui/primitives'

/** Real SOL price from the server, with attribution, skeleton and error states. */
export function PriceCard() {
  const q = usePrices()
  const now = useNow()
  if (q.isPending) {
    return (
      <Card>
        <Skeleton width={90} height={14} />
        <Skeleton width={160} height={36} style={{ marginTop: space.sm }} />
        <Skeleton width={140} height={12} style={{ marginTop: space.sm }} />
      </Card>
    )
  }
  if (q.isError) {
    return <ErrorCard title="Prices are unavailable" message={`${errorMessage(q.error)} Check the server in Profile.`} onRetry={() => void q.refetch()} />
  }
  const p = q.data
  const change = p.sol.change24hPct
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <MonoValue label="SOL price" value={formatUsd(p.sol.usd)} />
        {change !== null ? <Pill label={`${formatPct(change, { signed: true })} 24h`} tone={change >= 0 ? 'up' : 'neutral'} /> : null}
      </View>
      <Text style={[type.small, { marginTop: space.sm }]}>
        USDC {formatUsd(p.usdc.usd)} · {p.attribution} · {formatAgo(p.fetchedAt, now)}
        {p.stale ? ' · cached copy' : ''}
      </Text>
      {p.stale ? <Text style={[type.small, { color: color.warn, marginTop: space.xs }]}>CoinGecko did not answer; showing the last saved prices.</Text> : null}
    </Card>
  )
}

import { useLocalSearchParams, useRouter } from 'expo-router'
import { Linking, StyleSheet, Text, View } from 'react-native'
import { AddressRow } from '../../components/AddressRow'
import { coinTitle } from '../../components/LaunchCard'
import { Sparkline } from '../../components/Sparkline'
import { LivePulseDot } from '../../components/ui/LivePulseDot'
import { StatTile, StatTiles, StatTilesSkeleton } from '../../components/StatTile'
import { Screen } from '../../components/ui/Screen'
import { Button, Card, Divider, ErrorCard, KeyValue, MonoValue, Pill, Skeleton } from '../../components/ui/primitives'
import { ApiError, errorMessage, type TokenInfo } from '../../lib/api'
import { formatAgo, formatCount, formatPct, formatSol, formatUsd, truncateAddress } from '../../lib/format'
import { authorityStatus, changeTone, holderBuckets, sparkValues } from '../../lib/sniper-view'
import { formatCoins, formatSolAmount } from '../../solana/launch-view'
import { poolView } from '../../solana/pool'
import { explorerAddressUrl } from '../../solana/send'
import { isValidAddress, type Launch, type MintMeta } from '../../solana/stirps'
import { useLaunchesQuery, useLaunchQuery, usePoolQuery } from '../../state/launches'
import { usePrices, useTokenInfo } from '../../state/queries'
import { ENV_SOLANA_RPC } from '../../state/session'
import { useNow } from '../../theme/motion'
import { color, radius, space, type } from '../../theme/tokens'

/** Bigint with thousands separators (LP amounts can pass 2^53). */
const groupBig = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export default function CoinScreen() {
  const router = useRouter()
  const params = useLocalSearchParams<{ mint: string; launch?: string }>()
  const mint = typeof params.mint === 'string' && isValidAddress(params.mint) ? params.mint : null
  const launchParam = typeof params.launch === 'string' && isValidAddress(params.launch) ? params.launch : null

  // Case A: a Stirps launch, by ?launch= (instant) or by matching the coin mint against every launch.
  const byParam = useLaunchQuery(launchParam)
  const all = useLaunchesQuery()
  const fromList = mint && !launchParam ? all.data?.find((l) => l.launch.coinMint === mint) : undefined
  const stirps =
    launchParam && byParam.data && byParam.data.launch.coinMint === mint
      ? byParam.data
      : fromList
        ? { address: fromList.address, launch: fromList.launch, meta: fromList.meta }
        : null
  // Case B starts straight away unless we were told this is a Stirps launch.
  const token = useTokenInfo(mint && !launchParam ? mint : null)

  if (!mint) {
    return (
      <Screen title="Coin" topInset={false}>
        <ErrorCard
          title="This is not a coin address"
          message="The link is broken or incomplete."
          onRetry={() => router.back()}
          retryLabel="Back"
        />
      </Screen>
    )
  }
  if (stirps) return <StirpsPool address={stirps.address} launch={stirps.launch} meta={stirps.meta} />

  const stillLooking =
    (launchParam && byParam.isPending) || (!launchParam && (token.isPending || (all.isPending && !token.data)))
  if (stillLooking) return <CoinSkeleton />
  if (launchParam && (byParam.isError || !byParam.data || byParam.data.launch.coinMint !== mint)) {
    return (
      <Screen title="Coin" topInset={false}>
        <ErrorCard
          title="Could not read this launch"
          message={byParam.isError ? errorMessage(byParam.error) : 'The launch and coin in this link do not match.'}
          onRetry={() => void byParam.refetch()}
        />
      </Screen>
    )
  }
  if (token.isError) {
    const status = token.error instanceof ApiError ? token.error.status : 0
    return (
      <Screen title="Coin" topInset={false}>
        <ErrorCard
          title={status === 404 ? 'CoinGecko has no data for this coin yet' : 'Could not load this coin'}
          message={
            status === 404
              ? 'Brand-new coins appear on CoinGecko once they have a pool with trades. Try again in a few minutes.'
              : `${errorMessage(token.error)} Check the server in Profile.`
          }
          onRetry={() => void token.refetch()}
        />
        <AddressRow label="Coin mint" address={mint} explorerUrl={explorerAddressUrl(mint, 'mainnet')} />
      </Screen>
    )
  }
  if (!token.data) return <CoinSkeleton />
  return <MarketCoin t={token.data} refreshing={token.isRefetching} refetch={() => void token.refetch()} />
}

function CoinSkeleton() {
  return (
    <Screen title="Coin" topInset={false}>
      <Card>
        <Skeleton width={120} height={14} />
        <Skeleton width={200} height={36} style={{ marginTop: space.sm }} />
        <Skeleton width={'100%'} height={58} style={{ marginTop: space.md }} />
      </Card>
      <StatTilesSkeleton />
      <Card>
        <Skeleton width={'100%'} height={10} radius={5} />
        <Skeleton width={'60%'} height={14} style={{ marginTop: space.md }} />
      </Card>
    </Screen>
  )
}

// ------------------------------------------------------------------ Case A: Stirps launch, on-chain Raydium

function StirpsPool({ address, launch, meta }: { address: string; launch: Launch; meta: MintMeta | null }) {
  const router = useRouter()
  const prices = usePrices()
  const solUsd = prices.data?.sol.usd ?? null
  const pool = usePoolQuery(address, launch)
  const { name, symbol } = coinTitle(meta, launch.coinMint)
  const unit = symbol ?? 'coins'
  const back = (
    <Button
      label="Open the launch"
      variant="outline"
      onPress={() => router.push({ pathname: '/launch/[address]', params: { address } })}
    />
  )

  if (launch.state !== 'PoolOpen') {
    return (
      <Screen title={name} kicker={symbol ?? 'Stirps launch'} topInset={false}>
        <Card>
          <Text style={type.body}>
            {launch.state === 'Failed'
              ? 'This launch did not reach its minimum raise'
              : 'The Raydium pool is not open yet'}
          </Text>
          <Text style={[type.label, { marginTop: space.xs }]}>
            {launch.state === 'Failed'
              ? 'No pool opened. Full refunds for every buyer.'
              : 'Opens after the window, at the sale price.'}
          </Text>
        </Card>
        {back}
      </Screen>
    )
  }

  const d = pool.data
  const v = poolView(launch, {
    solReserveLamports: d?.solReserveLamports ?? null,
    coinReserve: d?.coinReserve ?? null,
    lpSupply: d?.lpSupply ?? null,
    solUsd,
  })
  const ch = changeTone(v.vsLaunchPct)
  const poolUrl = explorerAddressUrl(launch.poolState, ENV_SOLANA_RPC)

  return (
    <Screen
      title={name}
      kicker={symbol ?? 'Stirps launch'}
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <LivePulseDot />
          <Pill label="Pool open" tone="up" />
        </View>
      }
      topInset={false}
      refreshing={pool.isRefetching}
      onRefresh={() => void pool.refetch()}
    >
      <Card>
        {pool.isPending ? (
          <>
            <Skeleton width={120} height={14} />
            <Skeleton width={200} height={36} style={{ marginTop: space.sm }} />
          </>
        ) : pool.isError ? (
          <Text style={type.label}>Could not read the pool: {errorMessage(pool.error)}</Text>
        ) : (
          <>
            <MonoValue label="Price in the pool now" value={v.spotSol !== null ? formatSolAmount(v.spotSol) : '--'} />
            <View style={styles.subRow}>
              <Text style={type.small}>
                {v.spotUsd !== null ? `${formatUsd(v.spotUsd)} per coin` : 'USD unavailable right now'}
              </Text>
              <Text style={[type.amount, { color: ch.tone === 'up' ? color.up : color.ink }]}>{ch.text} vs launch</Text>
            </View>
          </>
        )}
        <View style={styles.pills}>
          <Pill label="On-chain Raydium · devnet" tone="ink" />
          <Text style={type.small}>SOL/USD by CoinGecko API</Text>
        </View>
      </Card>

      <Card title="Pool reserves">
        <KeyValue k="SOL in the pool" v={d?.solReserveLamports != null ? formatSol(d.solReserveLamports) : '--'} />
        <KeyValue
          k={`${unit} in the pool`}
          v={d?.coinReserve != null ? formatCoins(d.coinReserve, launch.coinDecimals, 2) : '--'}
        />
        <KeyValue k="Total liquidity" v={formatUsd(v.liquidityUsd)} />
        <KeyValue k="Launch price" v={formatSolAmount(v.launchSol)} />
        <KeyValue k="Spot price" v={v.spotSol !== null ? formatSolAmount(v.spotSol) : '--'} />
        <Text style={[type.small, { marginTop: space.xs }]}>Vault balances, incl. uncollected swap fees</Text>
      </Card>

      <Card
        title="Liquidity locked permanently"
        right={d?.lpSupply === 0n ? <Pill label="Verified" tone="up" /> : undefined}
      >
        <KeyValue k="LP tokens burned at open" v={launch.lpBurnAmount > 0n ? groupBig(launch.lpBurnAmount) : '--'} />
        <KeyValue k="LP tokens that exist now" v={d?.lpSupply != null ? groupBig(d.lpSupply) : '--'} />
        <Text style={[type.small, { marginTop: space.xs, marginBottom: space.xs }]}>
          {d?.lpSupply === 0n
            ? 'No LP left: liquidity can never be withdrawn.'
            : d?.lpSupply != null
              ? 'Some LP tokens still exist: check the pool on Explorer.'
              : 'Live LP supply unavailable right now.'}
        </Text>
        <AddressRow label="Raydium pool" address={launch.poolState} explorerUrl={poolUrl} />
        <AddressRow
          label="LP mint"
          address={launch.lpMint}
          explorerUrl={explorerAddressUrl(launch.lpMint, ENV_SOLANA_RPC)}
        />
        <Button
          label="Inspect pool on Explorer"
          variant="outline"
          onPress={() => void Linking.openURL(poolUrl)}
          style={{ marginTop: space.sm }}
        />
      </Card>
      {back}
    </Screen>
  )
}

// ------------------------------------------------------------------ Case B: any coin, CoinGecko through the server

const SHADE = [color.ink, color.grey, color.grey2, color.line]

function MarketCoin({ t, refreshing, refetch }: { t: TokenInfo; refreshing: boolean; refetch: () => void }) {
  const now = useNow()
  const values = sparkValues(t.ohlcvHourly)
  const first = values[0]
  const last = values[values.length - 1]
  const dayCh = changeTone(first !== undefined && last !== undefined && first > 0 ? (last / first - 1) * 100 : null)
  const buckets = holderBuckets(t.holders.distributionPct)
  const mintAuth = authorityStatus(t, 'mint')
  const freezeAuth = authorityStatus(t, 'freeze')
  const title = t.name ?? truncateAddress(t.address, 4, 4)
  return (
    <Screen title={title} kicker={t.symbol ?? 'Coin'} topInset={false} refreshing={refreshing} onRefresh={refetch}>
      <Card style={{ paddingHorizontal: 0 }}>
        <View style={{ paddingHorizontal: 14 }}>
          <MonoValue label="Price" value={formatUsd(t.priceUsd)} />
          <View style={styles.subRow}>
            <Text style={type.small}>
              {values.length >= 2 ? `Last ${values.length} hours` : 'No hourly history yet'}
            </Text>
            {values.length >= 2 ? (
              <Text style={[type.amount, { color: dayCh.tone === 'up' ? color.up : color.ink }]}>{dayCh.text}</Text>
            ) : null}
          </View>
        </View>
        {values.length >= 2 ? (
          <View style={{ marginTop: space.sm }}>
            <Sparkline values={values} label={`Hourly price over ${values.length} hours, ${dayCh.text}`} />
          </View>
        ) : null}
      </Card>

      <StatTiles>
        <StatTile
          label={t.marketCapUsd !== null ? 'Market cap' : 'FDV'}
          value={formatUsd(t.marketCapUsd ?? t.fdvUsd, { compact: true })}
          sub={
            t.marketCapUsd !== null && t.fdvUsd !== null ? `FDV ${formatUsd(t.fdvUsd, { compact: true })}` : undefined
          }
        />
        <StatTile label="Liquidity" value={formatUsd(t.liquidityUsd, { compact: true })} />
        <StatTile label="Volume 24h" value={formatUsd(t.volume24hUsd, { compact: true })} />
      </StatTiles>

      <Card title="Holders" right={<Text style={type.amount}>{formatCount(t.holders.count)}</Text>}>
        {buckets ? (
          <>
            <View
              style={styles.distBar}
              accessible
              accessibilityLabel={buckets.map((b) => `${b.label} ${formatPct(b.pct, { decimals: 1 })}`).join(', ')}
            >
              {buckets.map((b, i) => (
                <View key={b.key} style={{ flex: b.pct, backgroundColor: SHADE[i] ?? color.line }} />
              ))}
            </View>
            <View style={styles.legend}>
              {buckets.map((b, i) => (
                <View key={b.key} style={styles.legendItem}>
                  <View style={[styles.swatch, { backgroundColor: SHADE[i] ?? color.line }]} />
                  <Text style={type.small}>
                    {b.label}{' '}
                    <Text style={[type.small, { color: color.ink, fontFamily: 'JetBrainsMono_700Bold' }]}>
                      {formatPct(b.pct, { decimals: 1 })}
                    </Text>
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : (
          <Text style={type.label}>Holder distribution not reported yet.</Text>
        )}
        <Divider />
        <KeyValue k="Mint authority" v={mintAuth ?? 'Not reported'} mono={false} />
        <KeyValue k="Freeze authority" v={freezeAuth ?? 'Not reported'} mono={false} />
        {mintAuth === 'Active' || freezeAuth === 'Active' ? (
          <Text style={[type.small, { color: color.warn }]}>
            An active authority can mint more coins or freeze holders.
          </Text>
        ) : null}
      </Card>

      <Card title="Top holders">
        {t.topHolders.length > 0 ? (
          t.topHolders.slice(0, 10).map((h, i) => (
            <View key={`${h.address ?? i}`}>
              {i > 0 ? <Divider /> : null}
              <View style={styles.holder}>
                <Text style={[type.amount, { width: 32, color: color.grey }]}>#{h.rank ?? i + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text
                    style={type.amount}
                    onPress={
                      h.address
                        ? () => void Linking.openURL(explorerAddressUrl(h.address as string, 'mainnet'))
                        : undefined
                    }
                    accessibilityRole={h.address ? 'link' : undefined}
                  >
                    {h.label ?? truncateAddress(h.address, 4, 4)}
                  </Text>
                  <Text style={type.small}>{formatUsd(h.valueUsd, { compact: true })}</Text>
                </View>
                <Text style={type.amount}>{formatPct(h.percentage, { decimals: 2 })}</Text>
              </View>
            </View>
          ))
        ) : (
          <Text style={type.label}>Holder list not indexed yet.</Text>
        )}
      </Card>

      <AddressRow label="Coin mint" address={t.address} explorerUrl={explorerAddressUrl(t.address, 'mainnet')} />
      <Text style={[type.small, { color: color.grey }]}>
        {t.attribution} · {t.stale ? 'cached, CoinGecko unreachable · ' : ''}updated {formatAgo(t.fetchedAt, now)}
      </Text>
    </Screen>
  )
}

const styles = StyleSheet.create({
  subRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xs },
  pills: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md, flexWrap: 'wrap' },
  distBar: {
    flexDirection: 'row',
    height: 10,
    borderRadius: radius.pill,
    overflow: 'hidden',
    backgroundColor: color.bgWash,
    gap: 2,
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.sm, marginBottom: space.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3, borderWidth: 1, borderColor: color.line },
  holder: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 },
})

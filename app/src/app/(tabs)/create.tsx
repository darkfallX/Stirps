import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Text, View } from 'react-native'
import { AddressRow } from '../../components/AddressRow'
import { ComparablesCard } from '../../components/ComparablesCard'
import { Chips, TextField } from '../../components/ui/Form'
import { Screen } from '../../components/ui/Screen'
import { Segmented } from '../../components/ui/Segmented'
import { Button, Card, KeyValue, Pill, Skeleton } from '../../components/ui/primitives'
import { errorMessage } from '../../lib/api'
import { impliedFdvUsd } from '../../lib/create-launch-view'
import { formatPct, formatSol, formatUsd } from '../../lib/format'
import {
  coinNameErrors,
  deriveLaunchParams,
  type LaunchInput,
  type MintError,
  POOL_RESERVE_LAMPORTS,
  type UnsoldPolicyName,
} from '../../solana/create-launch'
import { formatCoins } from '../../solana/launch-view'
import { isValidAddress } from '../../solana/stirps'
import { type CreateState, useCreateLaunch, useMintForLaunch } from '../../state/create-action'
import { usePrices } from '../../state/queries'
import { connectError, useSession } from '../../state/session'
import { useNow } from '../../theme/motion'
import { color, space, type } from '../../theme/tokens'

type Mode = 'new' | 'existing'
type Unlock = 'all' | '50_7' | '25_14'
const DAY = 86_400
const UNLOCK: Record<Unlock, { tge: number; vest: bigint; label: string }> = {
  all: { tge: 10_000, vest: 0n, label: 'All at open' },
  '50_7': { tge: 5_000, vest: BigInt(7 * DAY), label: '50% + 7d' },
  '25_14': { tge: 2_500, vest: BigInt(14 * DAY), label: '25% + 14d' },
}
const MINT_PROBLEM: Record<MintError, string> = {
  NotAMint: 'This address is not a token mint',
  NotInitialized: 'This mint is not initialized',
  HasMintAuthority: 'The supply is not fixed: a mint authority can still print coins',
  HasFreezeAuthority: 'A freeze authority could freeze buyers or the pool',
  ExtensionNotAllowed: 'It uses a Token-2022 extension that is not safe for a launch',
  Malformed: 'Its extension data is malformed',
}
const STEP: Record<string, string> = {
  building: 'Preparing the transaction...',
  wallet: 'Confirm in wallet...',
  confirming: 'Confirming on Solana...',
}

export default function CreateScreen() {
  const router = useRouter()
  const { wallet } = useSession()
  const prices = usePrices()
  const solUsd = prices.data?.sol.usd ?? null
  const nowMs = useNow(30_000)
  const { state, create, reset } = useCreateLaunch()

  const [mode, setMode] = useState<Mode>('new')
  const [name, setName] = useState('')
  const [symbol, setSymbol] = useState('')
  const [decimals, setDecimals] = useState('6')
  const [mintAddr, setMintAddr] = useState('')
  const [sale, setSale] = useState('10000')
  const [cap, setCap] = useState('1000')
  const [price, setPrice] = useState('0.0001')
  const [startIn, setStartIn] = useState(0)
  const [length, setLength] = useState(24 * 3600)
  const [minRaise, setMinRaise] = useState('0.05')
  const [poolShare, setPoolShare] = useState(8000)
  const [unlock, setUnlock] = useState<Unlock>('50_7')
  const [unsold, setUnsold] = useState<UnsoldPolicyName>('ReturnToCreator')

  const mintQ = useMintForLaunch(mode === 'existing' ? mintAddr : '', wallet)
  const mint = mode === 'existing' ? (mintQ.data ?? null) : null
  const dec = mode === 'new' ? Number(decimals) : (mint?.check.decimals ?? 0)

  const input = (launchId: bigint, nowSec: bigint): LaunchInput => {
    const start = startIn === 0 ? nowSec - 5n : nowSec + BigInt(startIn)
    return {
      launchId,
      coinsForSaleWhole: sale,
      perPhoneCapWhole: cap,
      priceSolPerCoin: price,
      decimals: Number.isFinite(dec) ? dec : -1,
      windowStartSec: start,
      windowEndSec: start + BigInt(length),
      minRaiseSol: minRaise,
      poolShareBps: poolShare,
      tgeUnlockBps: UNLOCK[unlock].tge,
      vestingDurationSecs: UNLOCK[unlock].vest,
      unsoldPolicy: unsold,
    }
  }
  const nowSec = BigInt(Math.floor(nowMs / 1000))
  const d = deriveLaunchParams(input(0n, nowSec), nowSec)
  const names = mode === 'new' ? coinNameErrors(name, symbol) : {}
  const unit = (mode === 'new' ? symbol.trim() : '') || 'coins'
  const priceNum = Number(price)
  const priceSol = Number.isFinite(priceNum) && priceNum > 0 ? priceNum : null
  const needed = d.coinsForSale !== null && d.poolCoins !== null ? d.coinsForSale + d.poolCoins : null
  const totalSupplyBase = mode === 'new' ? needed : (mint?.check.supply ?? null)
  const fdv = impliedFdvUsd(totalSupplyBase !== null ? Number(totalSupplyBase) / 10 ** dec : null, priceSol, solUsd)

  // Everything that must be true before the button turns on, in the order a person would fix it.
  const blockers: string[] = []
  if (mode === 'new') {
    if (names.name) blockers.push(names.name)
    if (names.symbol) blockers.push(names.symbol)
  } else if (!isValidAddress(mintAddr.trim())) blockers.push('Paste the mint address of your coin')
  else if (mintQ.isPending) blockers.push('Checking the mint...')
  else if (mintQ.isError) blockers.push(`Could not read the mint: ${errorMessage(mintQ.error)}`)
  else if (!mint) blockers.push('No account exists at this address on devnet')
  else if (mint.check.error) blockers.push(MINT_PROBLEM[mint.check.error])
  else if (needed !== null && mint.walletBalance !== null && mint.walletBalance < needed)
    blockers.push('Your wallet holds fewer coins than the sale plus pool needs')
  blockers.push(...Object.values(d.errors).filter((e): e is string => !!e))

  const submit = () => {
    const now = BigInt(Math.floor(Date.now() / 1000))
    const fresh = deriveLaunchParams(input(BigInt(Date.now()), now), now)
    if (!fresh.params) return
    if (mode === 'new') void create({ mode: 'new', name, symbol, decimals: dec, params: fresh.params })
    else if (mint)
      void create({ mode: 'existing', mint: mintAddr.trim(), tokenProgram: mint.tokenProgram, params: fresh.params })
  }

  const fmt = (base: bigint | null) => (base !== null ? formatCoins(base, dec, dec) : '--')

  return (
    <Screen
      kicker="For projects"
      title="Create a launch"
      refreshing={prices.isRefetching}
      onRefresh={() => void prices.refetch()}
    >
      <ComparablesCard impliedFdvUsd={fdv} />

      <Segmented
        options={[
          { key: 'new', label: 'New coin' },
          { key: 'existing', label: 'Existing mint' },
        ]}
        value={mode}
        onChange={setMode}
      />

      <Card title="Coin">
        {mode === 'new' ? (
          <>
            <TextField
              label="Name"
              value={name}
              onChangeText={setName}
              placeholder="Stirps Root"
              maxLength={32}
              error={name ? names.name : null}
            />
            <TextField
              label="Symbol"
              value={symbol}
              onChangeText={(t) => setSymbol(t.toUpperCase())}
              placeholder="ROOT"
              autoCapitalize="characters"
              maxLength={10}
              error={symbol ? names.symbol : null}
            />
            <TextField
              label="Decimals"
              value={decimals}
              onChangeText={setDecimals}
              keyboardType="number-pad"
              maxLength={1}
              error={d.errors.decimals}
            />
            <Text style={[type.small, { marginTop: space.md }]}>Fixed supply. Name and symbol locked on chain.</Text>
          </>
        ) : (
          <>
            <TextField
              label="Mint address"
              value={mintAddr}
              onChangeText={setMintAddr}
              placeholder="Your coin's mint"
              autoCapitalize="none"
            />
            <MintChecks q={mintQ} needed={needed} dec={dec} />
          </>
        )}
      </Card>

      <Card title="Sale terms">
        <TextField
          label="Coins for sale"
          value={sale}
          onChangeText={setSale}
          keyboardType="decimal-pad"
          error={d.errors.coinsForSale}
        />
        <TextField
          label="Max per phone"
          value={cap}
          onChangeText={setCap}
          keyboardType="decimal-pad"
          error={d.errors.perPhoneCap}
          hint={
            d.maxSharePerPhonePct !== null && d.levelStep !== null
              ? `≤ ${formatPct(d.maxSharePerPhonePct)} max per phone · 10 levels of ${fmt(d.levelStep)} ${unit}`
              : null
          }
        />
        <TextField
          label="Fixed price per coin"
          value={price}
          onChangeText={setPrice}
          keyboardType="decimal-pad"
          suffix="SOL"
          error={d.errors.price}
          hint={
            priceSol !== null && solUsd !== null
              ? `${formatUsd(priceSol * solUsd)} per coin at today's SOL price · Data by CoinGecko API`
              : null
          }
        />
      </Card>

      <Card title="Window and safeguards">
        <Chips
          label="Starts"
          options={[
            { key: 0, label: 'Now' },
            { key: 900, label: '15m' },
            { key: 3600, label: '1h' },
            { key: DAY, label: '24h' },
          ]}
          value={startIn}
          onChange={setStartIn}
        />
        <Chips
          label="Window length"
          options={[
            { key: 3600, label: '1h' },
            { key: 6 * 3600, label: '6h' },
            { key: DAY, label: '24h' },
            { key: 2 * DAY, label: '48h' },
          ]}
          value={length}
          onChange={setLength}
        />
        <TextField
          label="Minimum raise"
          value={minRaise}
          onChangeText={setMinRaise}
          keyboardType="decimal-pad"
          suffix="SOL"
          error={d.errors.minRaise}
          hint="Full refund to every buyer if not met"
        />
        <Chips
          label="Share of the raise into the Raydium pool"
          options={[
            { key: 5000, label: '50%' },
            { key: 7000, label: '70%' },
            { key: 8000, label: '80%' },
            { key: 10_000, label: '100%' },
          ]}
          value={poolShare}
          onChange={setPoolShare}
        />
        <Chips
          label="Buyer unlock"
          options={(Object.keys(UNLOCK) as Unlock[]).map((k) => ({ key: k, label: UNLOCK[k].label }))}
          value={unlock}
          onChange={setUnlock}
        />
        <Chips
          label="Unsold coins"
          options={[
            { key: 'ReturnToCreator', label: 'Return to creator' },
            { key: 'Burn', label: 'Burn' },
          ]}
          value={unsold}
          onChange={setUnsold}
        />
      </Card>

      <Card title="What you will sign">
        {mode === 'new' ? <KeyValue k="New coin, fixed supply" v={`${fmt(needed)} ${unit}`} /> : null}
        <KeyValue k="Sale coins" v={`${fmt(d.coinsForSale)} ${unit}`} />
        <KeyValue k="Pool coins" v={`${fmt(d.poolCoins)} ${unit}`} />
        <KeyValue k="Into the sale vault" v={`${fmt(needed)} ${unit}`} />
        <KeyValue k="Pool fee and rent reserve" v={formatSol(POOL_RESERVE_LAMPORTS, 2)} />
        <KeyValue
          k="Most this sale can raise"
          v={d.maxRaiseLamports !== null ? formatSol(d.maxRaiseLamports, 9) : '--'}
        />
        <KeyValue k="Implied FDV" v={formatUsd(fdv, { compact: true })} />
        <Text style={[type.small, { marginTop: space.xs }]}>
          {mode === 'new' ? 'Mint and launch in one transaction. ' : ''}Unused reserve comes back. Rent and fee show in
          your wallet.
        </Text>
      </Card>

      <Submit
        state={state}
        wallet={wallet}
        blockers={blockers}
        mode={mode}
        onSubmit={submit}
        onReset={reset}
        onOpen={(a) => router.push({ pathname: '/launch/[address]', params: { address: a } })}
      />
    </Screen>
  )
}

function MintChecks({
  q,
  needed,
  dec,
}: {
  q: ReturnType<typeof useMintForLaunch>
  needed: bigint | null
  dec: number
}) {
  if (!q.isEnabled) return null
  if (q.isPending) return <Skeleton width={'100%'} height={96} style={{ marginTop: space.md }} />
  if (q.isError)
    return (
      <Text style={[type.small, { color: color.error, marginTop: space.sm }]}>
        Could not read the mint: {errorMessage(q.error)}
      </Text>
    )
  if (!q.data)
    return (
      <Text style={[type.small, { color: color.error, marginTop: space.sm }]}>
        No account exists at this address on devnet.
      </Text>
    )
  const c = q.data.check
  const row = (ok: boolean | null, label: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs }}>
      <Pill label={ok === null ? '--' : ok ? 'Yes' : 'No'} tone={ok === null ? 'neutral' : ok ? 'up' : 'error'} />
      <Text style={type.label}>{label}</Text>
    </View>
  )
  const enough = needed !== null && q.data.walletBalance !== null ? q.data.walletBalance >= needed : null
  return (
    <View style={{ marginTop: space.md }}>
      {row(c.isMint, 'A token mint')}
      {row(c.fixedSupply, 'Fixed supply (no mint authority)')}
      {row(c.noFreezeAuthority, 'No freeze authority')}
      {row(c.safeExtensions, 'Extensions allowed')}
      {row(
        enough,
        `Your balance ${q.data.walletBalance !== null ? formatCoins(q.data.walletBalance, dec, 2) : '--'} vs ${needed !== null ? formatCoins(needed, dec, 2) : '--'} needed`,
      )}
      {c.error ? (
        <Text style={[type.small, { color: color.error, marginTop: space.sm }]}>
          The program would refuse this coin: {MINT_PROBLEM[c.error]}.
        </Text>
      ) : null}
    </View>
  )
}

function Submit({
  state,
  wallet,
  blockers,
  mode,
  onSubmit,
  onReset,
  onOpen,
}: {
  state: CreateState
  wallet: string | null
  blockers: string[]
  mode: Mode
  onSubmit: () => void
  onReset: () => void
  onOpen: (launch: string) => void
}) {
  const { connect } = useSession()
  const [connecting, setConnecting] = useState(false)
  const [connectFail, setConnectFail] = useState<string | null>(null)
  const r = state.receipt
  if (r) {
    return (
      <Card title="Launch created" right={<Pill label="Confirmed" tone="up" />}>
        <AddressRow label="Launch" address={r.launchAddress} />
        <AddressRow label={r.mode === 'new' ? 'New coin mint' : 'Coin mint'} address={r.coinMint} />
        <AddressRow label="Signature" address={r.signature} explorerUrl={r.explorerUrl} />
        <Button label="Open launch" onPress={() => onOpen(r.launchAddress)} style={{ marginTop: space.md }} />
        <Button
          label="Open on Solana Explorer"
          variant="outline"
          onPress={() => void Linking.openURL(r.explorerUrl)}
          style={{ marginTop: space.sm }}
        />
        <Button label="Create another" variant="ghost" onPress={onReset} style={{ marginTop: space.xs }} />
      </Card>
    )
  }
  if (!wallet) {
    return (
      <View>
        <Button
          label="Connect wallet to create"
          loading={connecting}
          onPress={() => {
            setConnecting(true)
            setConnectFail(null)
            void connect()
              .catch((e: unknown) => setConnectFail(connectError(e)))
              .finally(() => setConnecting(false))
          }}
        />
        {connectFail ? (
          <Text style={[type.small, { marginTop: space.sm, textAlign: 'center' }]}>{connectFail}</Text>
        ) : null}
      </View>
    )
  }
  return (
    <View>
      {state.failure ? (
        <Card
          title={state.failure.kind === 'cancelled' ? 'Not signed' : 'Did not go through'}
          style={{ marginBottom: space.md }}
        >
          <Text style={type.body}>{state.failure.message.replace(/^Refused on chain · /, '')}</Text>
          {state.failure.explorerUrl ? (
            <Button
              label="Open on Solana Explorer"
              variant="outline"
              onPress={() => void Linking.openURL(state.failure?.explorerUrl as string)}
              style={{ marginTop: space.sm }}
            />
          ) : null}
        </Card>
      ) : null}
      <Button
        label={mode === 'new' ? 'Mint coin and create launch' : 'Create fair launch'}
        loading={state.running}
        disabled={blockers.length > 0 || state.running}
        onPress={onSubmit}
      />
      <Text
        style={[
          type.small,
          {
            marginTop: space.sm,
            textAlign: 'center',
            color: blockers.length && !state.running ? color.ink : color.grey,
          },
        ]}
      >
        {state.running ? (STEP[state.step ?? 'building'] ?? '') : (blockers[0] ?? 'One wallet prompt. Devnet only.')}
      </Text>
    </View>
  )
}

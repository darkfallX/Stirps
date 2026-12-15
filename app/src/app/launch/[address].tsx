import * as Clipboard from 'expo-clipboard'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useReminders, useReminderToggle } from '../../state/reminders'
import { FaucetButton } from '../../components/FaucetButton'
import { LivePulseDot } from '../../components/ui/LivePulseDot'
import { useBalanceQuery } from '../../features/account/data-access/use-balance-query'
import { coinTitle, FillBar } from '../../components/LaunchCard'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Screen } from '../../components/ui/Screen'
import { Button, Card, Divider, ErrorCard, KeyValue, MonoValue, Pill, Skeleton } from '../../components/ui/primitives'
import { errorMessage } from '../../lib/api'
import { formatCount, formatDuration, formatPct, formatSol, formatUsd, truncateAddress } from '../../lib/format'
import {
  countdownTarget,
  equalShareNow,
  fillOf,
  formatCoins,
  formatSolAmount,
  lamportsToSol,
  maxSharePct,
  type Phase,
  PHASE_PILL,
  phaseOf,
  positionOf,
  priceSolPerCoin,
} from '../../solana/launch-view'
import { costLamports, depositForLevel, levelAmount, LEVELS } from '../../solana/split'
import {
  ACCOUNT_SIZE,
  type CommitRecord,
  isValidAddress,
  type Launch,
  type MintMeta,
  type PassKind,
} from '../../solana/stirps'
import {
  type ActionFailure,
  type ActionReceipt,
  type ActionState,
  type ActionStep,
  useLaunchActions,
} from '../../state/actions'
import { useCommitRecordQuery, useLaunchQuery, useMyCommitMint, useRentExempt } from '../../state/launches'
import { usePrices } from '../../state/queries'
import { connectError, useSession } from '../../state/session'
import { useNow } from '../../theme/motion'
import { color, radius, space, type } from '../../theme/tokens'

/** Two signatures: the wallet's and the Ed25519 pass check, 5,000 lamports each. */
const COMMIT_FEE = 10_000n

export default function LaunchDetailScreen() {
  const router = useRouter()
  const params = useLocalSearchParams<{ address: string }>()
  const address = typeof params.address === 'string' && isValidAddress(params.address) ? params.address : null
  const q = useLaunchQuery(address)
  const prices = usePrices()
  const now = useNow(1000)

  if (!address) {
    return (
      <Screen title="Launch" topInset={false}>
        <ErrorCard
          title="This is not a launch address"
          message="The link is broken or incomplete."
          onRetry={() => router.back()}
          retryLabel="Back to launches"
        />
      </Screen>
    )
  }
  if (q.isPending) {
    return (
      <Screen title="Launch" topInset={false}>
        <Card>
          <Skeleton width={160} height={20} />
          <Skeleton width={200} height={36} style={{ marginTop: space.md }} />
          <Skeleton width={'100%'} height={6} radius={3} style={{ marginTop: space.md }} />
        </Card>
        <View style={styles.tiles}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} width={'31%'} height={78} radius={radius.tile} />
          ))}
        </View>
      </Screen>
    )
  }
  if (q.isError) {
    return (
      <Screen title="Launch" topInset={false}>
        <ErrorCard
          title="Could not read this launch"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      </Screen>
    )
  }
  if (!q.data) {
    return (
      <Screen title="Launch" topInset={false}>
        <ErrorCard
          title="Launch not found"
          message="No Stirps launch exists at this address on devnet."
          onRetry={() => router.back()}
          retryLabel="Back to launches"
        />
      </Screen>
    )
  }
  return (
    <LaunchBody
      address={address}
      launch={q.data.launch}
      meta={q.data.meta}
      nowMs={now}
      solUsd={prices.data?.sol.usd ?? null}
      refetch={() => void q.refetch()}
      refreshing={q.isRefetching}
    />
  )
}

function LaunchBody({
  address,
  launch,
  meta,
  nowMs,
  solUsd,
  refetch,
  refreshing,
}: {
  address: string
  launch: Launch
  meta: MintMeta | null
  nowMs: number
  solUsd: number | null
  refetch: () => void
  refreshing: boolean
}) {
  const nowSec = BigInt(Math.floor(nowMs / 1000))
  const phase = phaseOf(launch, nowSec)
  const pill = PHASE_PILL[phase]
  const { name, symbol } = coinTitle(meta, launch.coinMint)
  const sol = priceSolPerCoin(launch)
  const fill = fillOf(launch)
  const share = equalShareNow(launch)
  const cd = countdownTarget(launch, nowSec)
  const myMint = useMyCommitMint()
  const record = useCommitRecordQuery(address, myMint.data)
  const actions = useLaunchActions(address, launch, myMint.data ?? null)
  const usd = (lamports: bigint) => (solUsd !== null ? formatUsd(lamportsToSol(lamports) * solUsd) : '--')
  const unit = symbol ?? 'coins'
  // Live: projected from the current buckets. After close: the split the program stored on chain.
  const settled = launch.state !== 'Live'
  const capPerPhone = settled ? (launch.oversubscribed ? launch.capStar : null) : share.perCappedPhone
  const capCost = settled
    ? capPerPhone !== null
      ? costLamports(capPerPhone, launch.priceNum, launch.priceDen)
      : null
    : share.costPerCappedPhone

  return (
    <Screen
      title={name}
      kicker={symbol ?? 'Launch'}
      right={
        <View style={styles.pillRow}>
          {phase === 'live' || phase === 'pool_open' ? <LivePulseDot /> : null}
          <Pill label={pill.label} tone={pill.tone} />
        </View>
      }
      topInset={false}
      refreshing={refreshing}
      onRefresh={refetch}
    >
      <Card>
        <MonoValue label="Fixed price per coin" value={formatSolAmount(sol)} />
        <Text style={[type.small, { marginTop: space.xs }]}>
          {solUsd !== null
            ? `${formatUsd(sol * solUsd)} at today's SOL price · Data by CoinGecko API`
            : 'USD price unavailable right now'}
        </Text>
        <Divider />
        <View style={styles.countRow}>
          <Text style={type.label}>
            {cd ? cd.label : phase === 'awaiting_close' || phase === 'upcoming' ? 'Window' : 'Window ended'}
          </Text>
          <Text style={type.amountLarge}>
            {cd ? formatDuration(Number(cd.at - nowSec) * 1000) : phase === 'awaiting_close' ? 'Ended' : pill.label}
          </Text>
        </View>
        <FillBar pct={fill.pct} />
      </Card>

      <View style={styles.tiles}>
        <Tile label="Phones" value={formatCount(launch.totalParticipants)} />
        <Tile
          label="Fill"
          value={`${formatPct(fill.pct, { decimals: 0 })}`}
          sub={fill.oversubscribed ? `${fill.label} demand` : 'of the sale'}
        />
        <Tile
          label={settled ? 'Final equal share' : 'Equal share'}
          value={
            launch.state === 'Failed'
              ? 'Refunded'
              : capPerPhone !== null
                ? formatCoins(capPerPhone, launch.coinDecimals, 2)
                : 'Full'
          }
          sub={
            launch.state === 'Failed'
              ? 'minimum not met'
              : capCost !== null
                ? `${unit} for ${formatSol(capCost)}`
                : 'everyone gets their commit'
          }
        />
      </View>
      {capPerPhone !== null && launch.state !== 'Failed' ? (
        <Pill
          label={settled ? 'Equal split final' : 'Equal split active'}
          tone={settled ? 'neutral' : 'ink'}
          style={{ alignSelf: 'flex-start' }}
        />
      ) : null}

      {record.data ? <PositionCard launch={launch} record={record.data} nowSec={nowSec} unit={unit} usd={usd} /> : null}

      <ActionBar
        address={address}
        phase={phase}
        launch={launch}
        nowSec={nowSec}
        record={record.data ?? null}
        recordLoading={!!myMint.data && record.isPending}
        usd={usd}
        unit={unit}
        actions={actions}
      />

      {phase === 'upcoming' || phase === 'live' ? (
        <ReminderCard address={address} launch={launch} name={name} phase={phase} />
      ) : null}

      <TermsCard launch={launch} address={address} unit={unit} />
    </Screen>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.tile} accessible accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}>
      <Text style={type.small}>{label}</Text>
      <Text style={[type.amountLarge, { fontSize: 18, lineHeight: 24 }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {sub ? (
        <Text style={[type.small, { fontSize: 11 }]} numberOfLines={2}>
          {sub}
        </Text>
      ) : null}
    </View>
  )
}

const PASS_BADGE: Record<PassKind, { label: string; tone: 'ink' | 'warn' }> = {
  DirectSgt: { label: 'Seeker verified', tone: 'ink' },
  DevnetSeekerPass: { label: 'Seeker pass · devnet', tone: 'ink' },
  DevnetJudgePass: { label: 'Judge pass · devnet', tone: 'warn' },
}

function PositionCard({
  launch,
  record,
  nowSec,
  unit,
  usd,
}: {
  launch: Launch
  record: CommitRecord
  nowSec: bigint
  unit: string
  usd: (l: bigint) => string
}) {
  const p = positionOf(launch, record, nowSec)
  const badge = PASS_BADGE[record.passKind]
  return (
    <Card title="Your position" right={<Pill label={badge.label} tone={badge.tone} />}>
      <KeyValue k="Deposited" v={`${formatSol(p.deposit)} · ${usd(p.deposit)}`} />
      <KeyValue k="Coins committed" v={`${formatCoins(p.committed, launch.coinDecimals)} ${unit}`} />
      <KeyValue k="Size" v={`Level ${p.level}/${LEVELS}`} mono={false} />
      {launch.state !== 'Failed' ? (
        <KeyValue
          k={p.final ? 'Your coins' : 'Your coins if it closed now'}
          v={`${formatCoins(p.allocation, launch.coinDecimals)} ${unit}`}
        />
      ) : null}
      <KeyValue k={launch.state === 'Failed' ? 'Refund owed' : 'SOL coming back'} v={formatSol(p.refundOwed)} />
      {launch.state === 'PoolOpen' ? (
        <>
          <KeyValue k="Unlocked so far" v={`${formatCoins(p.vested, launch.coinDecimals)} ${unit}`} />
          <KeyValue k="Ready to claim" v={`${formatCoins(p.claimable, launch.coinDecimals)} ${unit}`} />
        </>
      ) : null}
    </Card>
  )
}

type Actions = ReturnType<typeof useLaunchActions>

function stepLine(state: ActionState): string | null {
  if (!state.running || !state.step) return null
  const commit = state.running === 'commit'
  const s: Record<ActionStep, string> = {
    signing_in: '1/2 Signing in with your wallet...',
    getting_pass: 'Getting your one-time pass...',
    building: 'Preparing the transaction...',
    wallet: commit ? '2/2 Confirm in wallet...' : 'Confirm in wallet...',
    confirming: 'Confirming on Solana...',
  }
  return s[state.step]
}

const DONE_TITLE: Record<ActionReceipt['action'], string> = {
  create_launch: 'Launch created',
  commit: 'Commit confirmed',
  close_window: 'Window closed · split computed',
  fail_stuck_launch: 'Launch cancelled · refunds open',
  open_pool: 'Raydium pool opened · LP burned',
  claim_excess_refund: 'Excess SOL refunded',
  claim: 'Claimed',
  refund: 'Full SOL refund sent',
  close_commit: 'Account deposit returned',
  claim_creator_proceeds: 'Creator proceeds claimed',
  reclaim_failed: 'Coins and pool reserve reclaimed',
}

function SignatureRow({ signature }: { signature: string }) {
  return <CopyRow k="Signature" v={signature} />
}

/** Confirmed receipt, or the refusal, for the last action on this screen. */
function TxResult({
  state,
  launch,
  unit,
  usd,
  onDismiss,
}: {
  state: ActionState
  launch: Launch
  unit: string
  usd: (l: bigint) => string
  onDismiss: () => void
}) {
  const r = state.receipt
  const f = state.failure
  if (r) {
    return (
      <Card title={DONE_TITLE[r.action]} right={<Pill label="Confirmed" tone="up" />}>
        {r.commit ? (
          <>
            <KeyValue
              k="Deposited"
              v={`${formatSol(r.commit.depositLamports, 9)} · ${usd(r.commit.depositLamports)}`}
            />
            <KeyValue k="Coins" v={`${formatCoins(r.commit.coins, launch.coinDecimals)} ${unit}`} />
            <KeyValue k="Size" v={`Level ${r.commit.level}/${LEVELS}`} mono={false} />
            <KeyValue
              k="Pass"
              v={r.commit.passKind === 'seeker' ? 'Seeker verified' : 'Judge pass · devnet'}
              mono={false}
            />
          </>
        ) : null}
        {r.signature ? (
          <>
            <SignatureRow signature={r.signature} />
            <Button
              label="Open on Solana Explorer"
              variant="outline"
              onPress={() => void Linking.openURL(r.explorerUrl)}
              style={{ marginTop: space.sm }}
            />
          </>
        ) : null}
        <Button label="Done" variant="ghost" onPress={onDismiss} style={{ marginTop: space.xs }} />
      </Card>
    )
  }
  if (f) return <FailureCard f={f} onDismiss={onDismiss} />
  return null
}

function FailureCard({ f, onDismiss }: { f: ActionFailure; onDismiss: () => void }) {
  const landed = f.onChain && !!f.signature
  const title =
    f.kind === 'cancelled'
      ? 'Not signed'
      : landed
        ? 'Refused on chain'
        : f.onChain
          ? 'Refused in simulation'
          : 'Did not go through'
  return (
    <Card
      title={title}
      right={
        <Pill
          label={f.kind === 'cancelled' ? 'Cancelled' : f.onChain ? 'Refused' : 'Error'}
          tone={f.kind === 'cancelled' ? 'neutral' : 'error'}
        />
      }
    >
      <Text style={type.body}>{f.message.replace(/^Refused on chain · /, '')}</Text>
      {f.name ? (
        <Text style={[type.small, { marginTop: space.xs }]}>
          Program error {f.name}
          {f.code !== undefined ? ` (${f.code})` : ''}
        </Text>
      ) : null}
      {landed ? (
        <Text style={[type.small, { marginTop: space.xs }]}>
          This failed transaction is on Solana. Anyone can check the program refused it.
        </Text>
      ) : f.onChain ? (
        <Text style={[type.small, { marginTop: space.xs }]}>
          The wallet simulated it and the program refused, so nothing was sent.
        </Text>
      ) : null}
      {f.signature ? <SignatureRow signature={f.signature} /> : null}
      {f.explorerUrl ? (
        <Button
          label={landed ? 'Open refusal on Explorer' : 'Open on Solana Explorer'}
          variant="outline"
          onPress={() => void Linking.openURL(f.explorerUrl as string)}
          style={{ marginTop: space.sm }}
        />
      ) : null}
      <Button label="Dismiss" variant="ghost" onPress={onDismiss} style={{ marginTop: space.xs }} />
    </Card>
  )
}

function ActionButton({
  label,
  name,
  actions,
  onPress,
  variant,
}: {
  label: string
  name: ActionReceipt['action']
  actions: Actions
  onPress: () => void
  variant?: 'primary' | 'outline'
}) {
  const running = actions.state.running
  return (
    <Button
      label={label}
      variant={variant}
      loading={running === name}
      disabled={!!running && running !== name}
      onPress={onPress}
      style={{ marginTop: variant === 'outline' ? space.sm : 0 }}
    />
  )
}

function ConnectButton({ label }: { label: string }) {
  const { connect } = useSession()
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <Button
        label={label}
        loading={connecting}
        onPress={() => {
          setConnecting(true)
          setError(null)
          void connect()
            .catch((e: unknown) => setError(connectError(e)))
            .finally(() => setConnecting(false))
        }}
      />
      {error ? <Text style={[type.small, { marginTop: space.sm }]}>{error}</Text> : null}
    </>
  )
}

function ActionBar({
  address,
  phase,
  launch,
  nowSec,
  record,
  recordLoading,
  usd,
  unit,
  actions,
}: {
  address: string
  phase: Phase
  launch: Launch
  nowSec: bigint
  record: CommitRecord | null
  recordLoading: boolean
  usd: (l: bigint) => string
  unit: string
  actions: Actions
}) {
  const router = useRouter()
  const { wallet, mode } = useSession()
  const [sheet, setSheet] = useState(false)
  const step = stepLine(actions.state)
  const balance = useBalanceQuery()
  // A nearly empty devnet wallet gets the faucet right where it would commit.
  const lowSol = balance.data != null && balance.data < 20_000_000n
  // The program's 3-day grace before anyone can fail a closed launch whose pool never opened.
  const stuck = launch.state === 'Closed' && nowSec >= launch.windowEnd + 259_200n
  const rent = useRentExempt(ACCOUNT_SIZE.CommitRecord).data ?? null
  const rentLabel = rent !== null ? ` · ${formatSol(rent)}` : ''
  const isCreator = !!wallet && wallet === launch.creator
  const pos = record ? positionOf(launch, record, nowSec) : null
  const settled =
    !!record &&
    !!pos &&
    ((launch.state === 'PoolOpen' && record.refundClaimed && record.tokensClaimed === pos.allocation) ||
      (launch.state === 'Failed' && record.refundedLamports === record.depositLamports))
  const result = sheet ? null : (
    <TxResult state={actions.state} launch={launch} unit={unit} usd={usd} onDismiss={actions.dismiss} />
  )
  const stepText = step ? <Text style={[type.small, { marginTop: space.sm }]}>{step}</Text> : null
  const tracker = (
    <Button
      label="View coin tracker"
      variant="outline"
      onPress={() => router.push({ pathname: '/coin/[mint]', params: { mint: launch.coinMint, launch: address } })}
      style={{ marginTop: space.sm }}
    />
  )

  if (phase === 'upcoming') {
    return (
      <Card>
        <Button label={`Window opens in ${formatDuration(Number(launch.windowStart - nowSec) * 1000)}`} disabled />
        <Text style={[type.small, { marginTop: space.sm }]}>Same window, same price for every phone.</Text>
      </Card>
    )
  }
  if (!wallet) {
    return (
      <Card>
        <ConnectButton label={phase === 'live' ? 'Connect wallet to commit' : 'Connect wallet'} />
        {phase === 'pool_open' ? tracker : null}
      </Card>
    )
  }

  switch (phase) {
    case 'live':
      if (mode === 'watch') {
        return (
          <Card title="Watch mode" right={<Pill label="Commit locked" />}>
            <Text style={type.label}>Needs a Seeker, or a devnet Judge pass.</Text>
            <Button
              label="Open Profile"
              variant="outline"
              onPress={() => router.navigate('/profile')}
              style={{ marginTop: space.md }}
            />
          </Card>
        )
      }
      if (recordLoading) return <Skeleton width={'100%'} height={48} radius={radius.button} />
      if (record) {
        return (
          <>
            {result}
            <Card title="Committed · 1 per phone" right={<Pill label="On chain" tone="up" />}>
              <Text style={type.label}>One commit per phone, enforced on chain.</Text>
              <ActionButton
                label="Try a second commit (refused on chain)"
                name="commit"
                variant="outline"
                actions={actions}
                onPress={() => void actions.commit(1, 'land')}
              />
              <Text style={[type.small, { marginTop: space.sm }]}>Lands on chain, refused. Devnet fee only.</Text>
              {stepText}
            </Card>
            {/* Stays mounted after the commit lands (the record appears and this branch takes over) so its receipt stays on screen. */}
            <CommitSheet
              visible={sheet}
              onClose={() => setSheet(false)}
              launch={launch}
              usd={usd}
              unit={unit}
              actions={actions}
              mode={mode}
            />
          </>
        )
      }
      return (
        <>
          {result}
          <Card>
            <Button label="Commit to launch" onPress={() => setSheet(true)} disabled={!!actions.state.running} />
            <Text style={[type.small, { marginTop: space.sm }]}>One commit per phone · 1/10 to 10/10 of the cap</Text>
            {lowSol ? <FaucetButton style={{ marginTop: space.md }} /> : null}
          </Card>
          <CommitSheet
            visible={sheet}
            onClose={() => setSheet(false)}
            launch={launch}
            usd={usd}
            unit={unit}
            actions={actions}
            mode={mode}
          />
        </>
      )
    case 'awaiting_close':
      return (
        <>
          {result}
          <Card>
            <ActionButton
              label="Close launch and share out coins"
              name="close_window"
              actions={actions}
              onPress={() => void actions.closeWindow()}
            />
            <Text style={[type.small, { marginTop: space.sm }]}>Anyone can close it · split computed on chain</Text>
            {stepText}
          </Card>
        </>
      )
    case 'closed':
      return (
        <>
          {result}
          <Card>
            <ActionButton
              label="Open the Raydium pool"
              name="open_pool"
              actions={actions}
              onPress={() => void actions.openPool()}
            />
            {record && pos && !record.refundClaimed && pos.refundOwed > 0n ? (
              <ActionButton
                label={`Claim excess refund · ${formatSol(pos.refundOwed)}`}
                name="claim_excess_refund"
                variant="outline"
                actions={actions}
                onPress={() => void actions.claimExcessRefund()}
              />
            ) : null}
            <Text style={[type.small, { marginTop: space.sm }]}>
              Anyone can open it · pool at the sale price · LP burned
            </Text>
            {stuck ? (
              <ActionButton
                label="Cancel stuck launch · enable refunds"
                name="fail_stuck_launch"
                variant="outline"
                actions={actions}
                onPress={() => void actions.failStuckLaunch()}
              />
            ) : null}
            {stepText}
          </Card>
        </>
      )
    case 'pool_open': {
      const canClaim = !!pos && (pos.claimable > 0n || (!record?.refundClaimed && pos.refundOwed > 0n))
      return (
        <>
          {result}
          <Card>
            {record && pos && canClaim ? (
              <ActionButton
                label={
                  pos.claimable > 0n
                    ? `Claim ${formatCoins(pos.claimable, launch.coinDecimals, 2)} ${unit}`
                    : `Claim SOL refund · ${formatSol(pos.refundOwed)}`
                }
                name="claim"
                actions={actions}
                onPress={() => void actions.claim()}
              />
            ) : record && !settled ? (
              <Text style={type.label}>Nothing to claim right now. More unlocks over time.</Text>
            ) : null}
            {record && settled ? (
              <ActionButton
                label={`Get back account deposit${rentLabel}`}
                name="close_commit"
                variant={canClaim ? 'outline' : 'primary'}
                actions={actions}
                onPress={() => void actions.closeCommit()}
              />
            ) : null}
            {isCreator && !launch.creatorSolClaimed ? (
              <ActionButton
                label={`Claim creator proceeds · ${formatSol(launch.creatorSolLamports)}`}
                name="claim_creator_proceeds"
                variant={record ? 'outline' : 'primary'}
                actions={actions}
                onPress={() => void actions.claimCreatorProceeds()}
              />
            ) : null}
            {tracker}
            {stepText}
          </Card>
        </>
      )
    }
    case 'failed':
      return (
        <>
          {result}
          <Card>
            <Text style={type.body}>The minimum raise was not met</Text>
            <Text style={[type.label, { marginTop: space.xs }]}>Every buyer gets a full refund from the program.</Text>
            <View style={{ marginTop: space.md }}>
              {record && pos && pos.refundOwed > 0n ? (
                <ActionButton
                  label={`Claim full SOL refund · ${formatSol(pos.refundOwed)}`}
                  name="refund"
                  actions={actions}
                  onPress={() => void actions.refund()}
                />
              ) : null}
              {record && settled ? (
                <ActionButton
                  label={`Get back account deposit${rentLabel}`}
                  name="close_commit"
                  variant="outline"
                  actions={actions}
                  onPress={() => void actions.closeCommit()}
                />
              ) : null}
              {isCreator && !launch.creatorReclaimedFailed ? (
                <ActionButton
                  label="Reclaim coins and pool reserve"
                  name="reclaim_failed"
                  variant="outline"
                  actions={actions}
                  onPress={() => void actions.reclaimFailed()}
                />
              ) : null}
            </View>
            {stepText}
          </Card>
        </>
      )
  }
}

function CommitSheet({
  visible,
  onClose,
  launch,
  usd,
  unit,
  actions,
  mode,
}: {
  visible: boolean
  onClose: () => void
  launch: Launch
  usd: (l: bigint) => string
  unit: string
  actions: Actions
  mode: 'seeker' | 'judge' | 'watch'
}) {
  const [level, setLevel] = useState(10)
  const rows = Array.from({ length: LEVELS }, (_, i) => {
    const k = i + 1
    let deposit: bigint | null = null
    try {
      deposit = depositForLevel(launch.perPhoneCap, k, launch.priceNum, launch.priceDen)
    } catch {
      deposit = null
    }
    return { k, coins: levelAmount(launch.perPhoneCap, k), deposit }
  })
  const chosen = rows[level - 1]
  const { running, receipt, failure } = actions.state
  const busy = running === 'commit'
  const step = stepLine(actions.state)
  const done = !busy && (receipt?.action === 'commit' || failure?.action === 'commit')
  const rent = useRentExempt(ACCOUNT_SIZE.CommitRecord).data ?? null

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      {done ? (
        <View>
          <TxResult
            state={actions.state}
            launch={launch}
            unit={unit}
            usd={usd}
            onDismiss={() => {
              actions.dismiss()
              if (receipt) onClose()
            }}
          />
        </View>
      ) : (
        <>
          <Text style={type.title}>How much to commit</Text>
          <Text style={[type.label, { marginTop: space.xs, marginBottom: space.md }]}>
            Oversubscribed: equal share, the rest comes back.
          </Text>
          <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 6 }} nestedScrollEnabled>
            {rows.map((r) => {
              const on = r.k === level
              return (
                <Pressable
                  key={r.k}
                  onPress={() => setLevel(r.k)}
                  disabled={busy}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on, disabled: busy }}
                  style={[styles.levelRow, on && styles.levelRowOn]}
                >
                  <Text style={[type.amount, { width: 92 }]} numberOfLines={1}>
                    {r.deposit !== null ? formatSol(r.deposit) : '--'}
                  </Text>
                  <Text style={[type.small, { width: 58 }]} numberOfLines={1}>
                    {r.deposit !== null ? usd(r.deposit) : '--'}
                  </Text>
                  <Text style={[type.mono, { flex: 1 }]} numberOfLines={1}>
                    {formatCoins(r.coins, launch.coinDecimals)} {unit}
                  </Text>
                  <Text style={[type.small, { width: 34, textAlign: 'right' }]}>{r.k}/10</Text>
                </Pressable>
              )
            })}
          </ScrollView>
          {chosen ? (
            <View style={styles.summary}>
              <Text style={[type.small, { marginBottom: space.xs }]}>You will sign</Text>
              <KeyValue
                k="Deposit"
                v={chosen.deposit !== null ? `${formatSol(chosen.deposit, 9)} · ${usd(chosen.deposit)}` : '--'}
              />
              <KeyValue
                k="Coins"
                v={`${formatCoins(chosen.coins, launch.coinDecimals, launch.coinDecimals)} ${unit}`}
              />
              <KeyValue k="Size" v={`Level ${chosen.k}/${LEVELS} of the per-phone cap`} mono={false} />
              <KeyValue
                k="Pass"
                v={mode === 'seeker' ? 'Seeker verified' : 'Judge pass · devnet · not a Seeker'}
                mono={false}
              />
              <KeyValue k="Sent to" v="Program SOL vault" mono={false} />
              <KeyValue k="Rent + fee" v={rent !== null ? formatSol(rent + COMMIT_FEE, 6) : '--'} />
              <Text style={[type.small, { marginTop: space.xs }]}>
                Account rent comes back after claim · USD at today&apos;s SOL price · Data by CoinGecko API
              </Text>
            </View>
          ) : null}
          <Button
            label={chosen?.deposit != null ? `Commit ${formatSol(chosen.deposit)}` : 'Commit'}
            loading={busy}
            disabled={!!running || chosen?.deposit === null}
            onPress={() => void actions.commit(level)}
            style={{ marginTop: space.md }}
          />
          <Text style={[type.small, { marginTop: space.sm, textAlign: 'center' }]}>
            {step ?? 'Two wallet prompts: sign in, then confirm.'}
          </Text>
        </>
      )}
    </BottomSheet>
  )
}

/** Local Android reminders at window open and close. Honest about permission and about what is scheduled. */
function ReminderCard({
  address,
  launch,
  name,
  phase,
}: {
  address: string
  launch: Launch
  name: string
  phase: Phase
}) {
  const reminders = useReminders()
  const toggle = useReminderToggle(address, launch, name)
  const set = (reminders.data?.byLaunch[address]?.length ?? 0) > 0
  const result = toggle.data
  // Errors explain themselves; otherwise one short line.
  const note = toggle.isError
    ? `Could not change the reminder: ${errorMessage(toggle.error)}`
    : result && !result.ok
      ? result.reason === 'permission'
        ? 'Notifications are off for Stirps in Android settings.'
        : 'The window has already closed.'
      : phase === 'upcoming'
        ? 'Alerts at open and close'
        : 'Alert at window close'
  return (
    <Card title="Reminders" right={set ? <Pill label="Reminder set" tone="up" /> : undefined}>
      <Text style={type.small}>{note}</Text>
      <Button
        label={set ? 'Cancel reminder' : 'Remind me'}
        variant={set ? 'outline' : 'primary'}
        loading={toggle.isPending}
        disabled={reminders.isPending}
        onPress={() => toggle.mutate(!set)}
        style={{ marginTop: space.md }}
      />
      {result && !result.ok && result.reason === 'permission' ? (
        <Button
          label="Open Android settings"
          variant="ghost"
          onPress={() => void Linking.openSettings()}
          style={{ marginTop: space.xs }}
        />
      ) : null}
    </Card>
  )
}

function CopyRow({ k, v }: { k: string; v: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Pressable
      onPress={() =>
        void Clipboard.setStringAsync(v).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }
      accessibilityRole="button"
      accessibilityLabel={`Copy ${k}`}
    >
      <KeyValue k={k} v={copied ? 'Copied' : truncateAddress(v, 6, 6)} />
    </Pressable>
  )
}

function TermsCard({ launch, address, unit }: { launch: Launch; address: string; unit: string }) {
  const days = Number(launch.vestingDurationSecs) / 86_400
  const unlock =
    launch.vestingDurationSecs === 0n
      ? 'All at pool open'
      : `${formatPct(launch.tgeUnlockBps / 100, { decimals: 0 })} at open, rest over ${days % 1 === 0 ? days : days.toFixed(1)} days`
  return (
    <Card title="Fair-launch terms">
      <KeyValue k="For sale" v={`${formatCoins(launch.coinsForSale, launch.coinDecimals)} ${unit}`} />
      <KeyValue
        k="Max per phone"
        v={`${formatCoins(launch.perPhoneCap, launch.coinDecimals)} · ${formatPct(maxSharePct(launch))}`}
      />
      <KeyValue k="Commit sizes" v="10 levels, 1/10 to 10/10" />
      <KeyValue k="Minimum raise" v={formatSol(launch.minRaiseLamports)} />
      <KeyValue k="If not met" v="Full refund" mono={false} />
      <KeyValue
        k="Liquidity pool"
        v={`${formatPct(launch.poolShareBps / 100, { decimals: 0 })} · Raydium · LP burned`}
      />
      <KeyValue k="Unlock" v={unlock} mono={false} />
      <KeyValue k="Unsold coins" v={launch.unsoldPolicy === 'Burn' ? 'Burned' : 'Return to creator'} mono={false} />
      <Divider />
      <CopyRow k="Coin mint" v={launch.coinMint} />
      <CopyRow k="Launch" v={address} />
      <CopyRow k="Creator" v={launch.creator} />
    </Card>
  )
}

const styles = StyleSheet.create({
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  countRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.md },
  tiles: { flexDirection: 'row', gap: 8, justifyContent: 'space-between' },
  tile: {
    flex: 1,
    backgroundColor: color.surface,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.line,
    padding: 12,
    gap: 2,
  },
  levelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  levelRowOn: { borderColor: color.ink, borderWidth: 1.5, backgroundColor: color.surfaceSubtle },
  summary: {
    marginTop: space.md,
    padding: space.md,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surfaceSubtle,
  },
})

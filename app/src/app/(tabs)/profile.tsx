import * as Clipboard from 'expo-clipboard'
import { type ReactNode, useState } from 'react'
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { FaucetButton } from '../../components/FaucetButton'
import { Screen } from '../../components/ui/Screen'
import { Button, Card, Divider, ErrorCard, KeyValue, MonoValue, Pill, Skeleton } from '../../components/ui/primitives'
import { useBalanceQuery } from '../../features/account/data-access/use-balance-query'
import { errorMessage, type Health } from '../../lib/api'
import { formatAgo, formatCount, formatSol, truncateAddress } from '../../lib/format'
import { useRouter } from 'expo-router'
import { coinTitle } from '../../components/LaunchCard'
import { isWidgetAvailable } from '../../lib/widget'
import { PHASE_PILL, phaseOf } from '../../solana/launch-view'
import { useMyLaunches } from '../../state/launches'
import { useEnableAlerts, useReminders } from '../../state/reminders'
import { connectError, ENV_SERVER_URL, isJudgeCodeShape, useSession } from '../../state/session'
import { useNow } from '../../theme/motion'
import { color, layout, radius, space, type } from '../../theme/tokens'

export default function ProfileScreen() {
  const { serverUrl } = useSession()
  return (
    <Screen kicker="You" title="Profile" showJudgeChip={false}>
      <WalletCard />
      <SeekerCard />
      <MyLaunchesCard />
      <JudgeCard />
      <NotificationsCard />
      {/* Server overrides stay one tap away, out of a first-time user's way. */}
      <DeveloperSection>
        {/* Keyed by the saved URL: when it restores from storage, the input shows it. */}
        <ServerCard key={serverUrl} />
      </DeveloperSection>
    </Screen>
  )
}

// ------------------------------------------------------------------ your launches

function MyLaunchesCard() {
  const router = useRouter()
  const { wallet, mode } = useSession()
  const my = useMyLaunches()
  const nowSec = BigInt(Math.floor(useNow(30_000) / 1000))
  if (!wallet && mode === 'watch') {
    return (
      <Card title="Your launches">
        <Text style={type.small}>Created or committed launches appear here.</Text>
      </Card>
    )
  }
  return (
    <Card
      title="Your launches"
      right={my.rows.length ? <Text style={type.small}>{formatCount(my.rows.length)}</Text> : undefined}
    >
      {my.isPending ? (
        <>
          <Skeleton width={'100%'} height={44} />
          <Skeleton width={'100%'} height={44} style={{ marginTop: space.sm }} />
        </>
      ) : my.error ? (
        <>
          <Text style={type.label}>Could not read your launches: {errorMessage(my.error)}</Text>
          <Button label="Try again" variant="outline" onPress={my.refetch} style={{ marginTop: space.md }} />
        </>
      ) : my.rows.length === 0 ? (
        <Text style={type.small}>Created or committed launches appear here.</Text>
      ) : (
        my.rows.map((r, i) => {
          const { name, symbol } = coinTitle(r.meta, r.launch.coinMint)
          const pill = PHASE_PILL[phaseOf(r.launch, nowSec)]
          return (
            <View key={r.address}>
              {i > 0 ? <Divider /> : null}
              <Pressable
                onPress={() => router.push({ pathname: '/launch/[address]', params: { address: r.address } })}
                accessibilityRole="button"
                accessibilityLabel={`${name}, ${pill.label}, ${r.roles.join(' and ')}`}
                style={styles.myRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={type.body} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={[type.small, { fontFamily: 'JetBrainsMono_500Medium' }]}>
                    {[symbol, r.roles.join(' · ')].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Pill label={pill.label} tone={pill.tone} />
              </Pressable>
            </View>
          )
        })
      )}
    </Card>
  )
}

// ------------------------------------------------------------------ notifications

function NotificationsCard() {
  const r = useReminders()
  const enable = useEnableAlerts()
  const permission = r.data?.permission
  const on = permission === 'granted'
  const push = enable.data?.push
  return (
    <Card
      title="Notifications"
      right={r.data ? <Pill label={on ? 'Enabled' : 'Off'} tone={on ? 'up' : 'neutral'} /> : undefined}
    >
      {r.isPending ? (
        <Skeleton width={'100%'} height={40} />
      ) : r.isError ? (
        <Text style={type.label}>Could not read notification settings: {errorMessage(r.error)}</Text>
      ) : (
        <>
          <KeyValue k="Launches with reminders" v={formatCount(r.data.watched)} />
          <KeyValue k="Home-screen widget" v={isWidgetAvailable ? 'Available' : 'Not in this build'} mono={false} />
        </>
      )}
      {!on ? (
        permission === 'denied' ? (
          <Button
            label="Open Android settings"
            variant="outline"
            onPress={() => void Linking.openSettings()}
            style={{ marginTop: space.md }}
          />
        ) : (
          <Button
            label="Enable launch alerts"
            loading={enable.isPending}
            onPress={() => enable.mutate()}
            style={{ marginTop: space.md }}
          />
        )
      ) : null}
      {permission === 'denied' ? (
        <Text style={[type.small, { marginTop: space.sm }]}>Blocked in Android settings.</Text>
      ) : null}
      {push && !push.registered ? <Text style={[type.small, { marginTop: space.sm }]}>{push.reason}</Text> : null}
      {push?.registered ? <Text style={[type.small, { marginTop: space.sm }]}>Remote alerts registered.</Text> : null}
      {enable.isError ? (
        <Text style={[type.small, { color: color.error, marginTop: space.sm }]}>{errorMessage(enable.error)}</Text>
      ) : null}
    </Card>
  )
}

// ------------------------------------------------------------------ developer

function DeveloperSection({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <View style={{ gap: space.md }}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Developer: server and network, ${open ? 'hide' : 'show'}`}
        style={styles.devRow}
      >
        <Text style={type.body}>Developer</Text>
        <Text style={type.small}>Server &amp; network · {open ? 'Hide' : 'Show'}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  )
}

// ------------------------------------------------------------------ wallet

function WalletCard() {
  const { wallet, connect, disconnect } = useSession()
  const balance = useBalanceQuery()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(connectError(e))
    } finally {
      setBusy(false)
    }
  }

  if (!wallet) {
    return (
      <Card title="Wallet">
        <Text style={type.small}>Connect to verify and commit.</Text>
        <Button
          label="Connect wallet"
          loading={busy}
          onPress={() => void run(connect)}
          style={{ marginTop: space.md }}
        />
        {error ? <Text style={[type.small, styles.errorText]}>{error}</Text> : null}
      </Card>
    )
  }

  return (
    <Card title="Wallet" right={<Pill label="Devnet" />}>
      {balance.isPending ? (
        <Skeleton width={150} height={28} />
      ) : (
        <MonoValue
          size="large"
          label="Balance"
          value={balance.isError ? 'Unavailable' : formatSol(balance.data ?? null)}
        />
      )}
      {balance.data != null && balance.data < 50_000_000n ? <FaucetButton style={{ marginTop: space.md }} /> : null}
      <Divider />
      <KeyValue k="Address" v={truncateAddress(wallet, 6, 6)} />
      <View style={styles.row}>
        <Button
          label={copied ? 'Copied' : 'Copy address'}
          variant="outline"
          style={{ flex: 1 }}
          onPress={() =>
            void Clipboard.setStringAsync(wallet).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }
        />
        <Button
          label="Disconnect"
          variant="outline"
          style={{ flex: 1 }}
          loading={busy}
          onPress={() => void run(disconnect)}
        />
      </View>
      {error ? <Text style={[type.small, styles.errorText]}>{error}</Text> : null}
    </Card>
  )
}

// ------------------------------------------------------------------ Seeker status

function SeekerCard() {
  const { seeker, recheckSeeker, wallet } = useSession()
  switch (seeker.kind) {
    case 'disconnected':
      return (
        <Card title="Seeker status" right={<Pill label="Not connected" />}>
          <Text style={type.label}>Connect a wallet to check for an SGT.</Text>
        </Card>
      )
    case 'checking':
      return (
        <Card title="Seeker status">
          <Skeleton width={160} height={22} />
          <Skeleton width={'80%'} height={12} style={{ marginTop: space.sm }} />
        </Card>
      )
    case 'seeker_verified':
      return (
        <Card title="Seeker status" right={<Pill label="Verified" tone="ink" />}>
          <MonoValue size="large" value={`Seeker #${formatCount(seeker.memberNumber)}`} />
          {seeker.skrName ? <KeyValue k="Seeker ID" v={seeker.skrName} /> : null}
          <KeyValue k="Genesis Token" v={truncateAddress(seeker.sgtMint, 6, 6)} />
          <Text style={type.small}>Verified on Solana mainnet</Text>
        </Card>
      )
    case 'watch_mode':
      return (
        <Card title="Seeker status" right={<Pill label="Watch mode" />}>
          <Text style={type.body}>No Seeker Genesis Token found on mainnet.</Text>
          {seeker.skrName ? <KeyValue k="Seeker ID" v={seeker.skrName} /> : null}
          <Text style={[type.small, { marginTop: space.xs }]}>
            Browse freely. Commit needs a Seeker{wallet ? ' or a Judge pass' : ''}.
          </Text>
          <Button label="Check again" variant="outline" onPress={recheckSeeker} style={{ marginTop: space.md }} />
        </Card>
      )
    case 'error':
      return (
        <ErrorCard
          title="Could not check your Seeker status"
          message={`${seeker.message} Check the server below.`}
          onRetry={recheckSeeker}
        />
      )
  }
}

// ------------------------------------------------------------------ Judge pass

function JudgeCard() {
  const { judgeCode, setJudgeCode, clearJudgeCode, seeker } = useSession()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (seeker.kind === 'seeker_verified') {
    return (
      <Card title="Judge pass" right={<Pill label="Devnet only" tone="warn" />}>
        <Text style={type.small}>Not needed: this wallet commits as a Seeker.</Text>
      </Card>
    )
  }

  if (judgeCode) {
    return (
      <Card title="Judge pass" right={<Pill label="Active" tone="warn" />}>
        <Text style={type.body}>Judge pass on. Devnet only, not a Seeker.</Text>
        <Text style={[type.small, { marginTop: space.xs }]}>One code acts as one phone.</Text>
        <KeyValue k="Code" v={`${judgeCode.slice(0, 6)}${'•'.repeat(6)}`} />
        <Button
          label="Turn off judge pass"
          variant="outline"
          onPress={() => void clearJudgeCode()}
          style={{ marginTop: space.sm }}
        />
      </Card>
    )
  }

  return (
    <Card title="Judge pass" right={<Pill label="Devnet only" tone="warn" />}>
      <Text style={type.small}>Devnet test code for non-Seeker phones.</Text>
      <TextInput
        value={draft}
        onChangeText={(t) => {
          setDraft(t)
          setError(null)
        }}
        placeholder="judge-xxxxxxxx"
        placeholderTextColor={color.grey2}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        accessibilityLabel="Judge code"
      />
      {error ? <Text style={[type.small, styles.errorText]}>{error}</Text> : null}
      <Button
        label="Use judge pass"
        disabled={!isJudgeCodeShape(draft)}
        onPress={() =>
          void setJudgeCode(draft)
            .then(() => setDraft(''))
            .catch((e: unknown) => setError(errorMessage(e)))
        }
        style={{ marginTop: space.sm }}
      />
    </Card>
  )
}

// ------------------------------------------------------------------ server

function ServerCard() {
  const { api, serverUrl, setServerUrl, resetServerUrl } = useSession()
  const [draft, setDraft] = useState(serverUrl)
  const [result, setResult] = useState<
    { ok: true; health: Health; ms: number } | { ok: false; message: string } | null
  >(null)
  const [testing, setTesting] = useState(false)
  const now = useNow()

  const test = async () => {
    setTesting(true)
    const t0 = Date.now()
    try {
      const health = await api.health()
      setResult({ ok: true, health, ms: Date.now() - t0 })
    } catch (e) {
      setResult({ ok: false, message: errorMessage(e) })
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    try {
      await setServerUrl(draft)
      setResult(null)
    } catch (e) {
      setResult({ ok: false, message: errorMessage(e) })
    }
  }

  return (
    <Card
      title="Server"
      right={
        result ? <Pill label={result.ok ? 'Connected' : 'Offline'} tone={result.ok ? 'up' : 'error'} /> : undefined
      }
    >
      <TextInput
        value={draft}
        onChangeText={setDraft}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={styles.input}
        accessibilityLabel="Server URL"
      />
      <View style={styles.row}>
        <Button
          label="Save"
          variant="outline"
          style={{ flex: 1 }}
          disabled={draft.trim() === serverUrl}
          onPress={() => void save()}
        />
        <Button label="Test connection" style={{ flex: 1 }} loading={testing} onPress={() => void test()} />
      </View>
      {serverUrl !== ENV_SERVER_URL ? (
        <Button
          label="Use default server"
          variant="ghost"
          onPress={() =>
            void resetServerUrl().then(() => {
              setDraft(ENV_SERVER_URL)
              setResult(null)
            })
          }
        />
      ) : null}
      {result?.ok ? (
        <View style={{ marginTop: space.sm }}>
          <Divider />
          <KeyValue k="Answered in" v={`${formatCount(result.ms)} ms`} />
          <KeyValue k="CoinGecko" v={result.health.coingeckoConfigured ? 'Connected' : 'Not configured'} mono={false} />
          <KeyValue k="Cluster" v={result.health.cluster} />
          <KeyValue k="Program" v={truncateAddress(result.health.programId, 6, 6)} />
          <KeyValue k="Launches analysed" v={formatCount(result.health.sniperPoolsCount)} />
          <KeyValue k="Last Sniper update" v={formatAgo(result.health.lastPollAt, now)} />
          {result.health.passSignerEphemeral ? (
            <Text style={[type.small, { color: color.warn, marginTop: space.xs }]}>
              Temporary pass signer: passes reset on restart.
            </Text>
          ) : null}
        </View>
      ) : result && !result.ok ? (
        <Text style={[type.small, styles.errorText]}>
          {result.message}
          {/^http:\/\//i.test(serverUrl) ? ' This build only connects to HTTPS servers.' : ''}
        </Text>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  devRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  myRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52 },
  row: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
  input: {
    marginTop: space.md,
    minHeight: layout.minTouch,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.button,
    paddingHorizontal: space.md,
    fontFamily: 'JetBrainsMono_500Medium',
    fontSize: 14,
    color: color.ink,
    backgroundColor: color.surface,
  },
  errorText: { color: color.error, marginTop: space.sm },
})

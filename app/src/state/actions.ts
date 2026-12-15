// Every on-chain action the app can take, signed with Mobile Wallet Adapter.
// One action at a time per screen: `useLaunchActions` owns the step, the
// confirmed receipt and the explained failure, and refreshes every query the
// transaction can change.
import { createSolanaRpc, getBase58Decoder } from '@solana/kit'
import { useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useCallback, useMemo, useRef, useState } from 'react'
import { type ActionName, explainError, type ExplainedError } from '../solana/errors'
import {
  ConfirmTimeoutError,
  explorerTxUrl,
  OnChainError,
  sendAndConfirm,
  type SendRpc,
  type SendStep,
  type SendWallet,
} from '../solana/send'
import { depositForLevel, levelAmount } from '../solana/split'
import { fetchCommitRecord, fetchLandedCommit, type Launch } from '../solana/stirps'
import {
  buildClaimCreatorProceedsIx,
  buildClaimExcessRefundIx,
  buildClaimIx,
  buildCloseCommitIx,
  buildCloseWindowIx,
  buildFailStuckLaunchIx,
  buildCommitWithPassIxs,
  buildOpenPoolIxs,
  buildReclaimFailedIx,
  buildRefundIx,
} from '../solana/tx'
import { PROGRAM_ID } from './launches'
import { ENV_SOLANA_RPC, useSession } from './session'

export type ActionStep = 'signing_in' | 'getting_pass' | SendStep

export const STEP_LABEL: Record<ActionStep, string> = {
  signing_in: '1/2 Signing in with your wallet',
  getting_pass: 'Getting your one-time pass',
  building: 'Preparing the transaction',
  wallet: 'Confirm in wallet',
  confirming: 'Confirming on Solana',
}

export interface ActionReceipt {
  action: ActionName
  signature: string
  explorerUrl: string
  /** Commit only. */
  commit?: { level: number; coins: bigint; depositLamports: bigint; passKind: 'seeker' | 'judge' }
}

export interface ActionFailure extends ExplainedError {
  action: ActionName
  /** Set when the transaction landed (refused on chain) or was sent but not seen in time. */
  signature?: string
  explorerUrl?: string
}

/** Wallet, RPC and program errors as one line, keeping the signature of anything that landed. */
export function mapError(e: unknown, action: ActionName): ActionFailure {
  const x = explainError(e, action)
  const signature = e instanceof OnChainError || e instanceof ConfirmTimeoutError ? e.signature : undefined
  return { ...x, action, signature, explorerUrl: signature ? explorerTxUrl(signature, ENV_SOLANA_RPC) : undefined }
}

let rpcSingleton: SendRpc | null = null
export function sendRpc(): SendRpc {
  rpcSingleton ??= createSolanaRpc(ENV_SOLANA_RPC) as unknown as SendRpc
  return rpcSingleton
}

export interface ActionState {
  running: ActionName | null
  step: ActionStep | null
  receipt: ActionReceipt | null
  failure: ActionFailure | null
}

const IDLE: ActionState = { running: null, step: null, receipt: null, failure: null }

/**
 * Actions for one launch. `commitMint` is the SGT mint (Seeker) or the judge
 * pseudo-mint the commit record is seeded with; claims need it.
 */
export function useLaunchActions(launchAddress: string, launch: Launch, commitMint: string | null) {
  const mw = useMobileWallet()
  const { api, signText, seeker, judgeCode, mode } = useSession()
  const qc = useQueryClient()
  const [state, setState] = useState<ActionState>(IDLE)
  const busy = useRef(false)

  const wallet = useMemo<SendWallet | null>(() => {
    const addr = mw.account?.address
    if (!addr) return null
    return {
      address: String(addr),
      // The singular signAndSendTransaction is deprecated in wallet-ui 4.4 and logs a warning; use the plural.
      signAndSendTransactions: (tx, slot) => mw.signAndSendTransactions(tx, slot),
      signTransactions: (tx) => mw.signTransactions(tx),
    }
  }, [mw])

  const refresh = useCallback(async () => {
    await Promise.all(
      [['launches'], ['launch'], ['commit-record'], ['my-commit-mint'], ['balance']].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    )
  }, [qc])

  const run = useCallback(
    async (
      action: ActionName,
      body: (w: SendWallet, step: (s: ActionStep) => void) => Promise<Omit<ActionReceipt, 'action' | 'explorerUrl'>>,
    ): Promise<ActionReceipt | null> => {
      if (busy.current) return null
      busy.current = true
      setState({ running: action, step: null, receipt: null, failure: null })
      const step = (s: ActionStep) => setState((p) => ({ ...p, step: s }))
      try {
        if (!wallet) throw new Error('Connect a wallet first')
        const r = await body(wallet, step)
        const receipt: ActionReceipt = { ...r, action, explorerUrl: explorerTxUrl(r.signature, ENV_SOLANA_RPC) }
        setState({ running: null, step: null, receipt, failure: null })
        return receipt
      } catch (e) {
        setState({ running: null, step: null, receipt: null, failure: mapError(e, action) })
        return null
      } finally {
        busy.current = false
        // A refused transaction still changes nothing, but a landed one (or a
        // timeout that later lands) might: always re-read the chain.
        void refresh()
      }
    },
    [wallet, refresh],
  )

  const send = useCallback(
    (
      w: SendWallet,
      step: (s: ActionStep) => void,
      instructions: Awaited<ReturnType<typeof buildOpenPoolIxs>>,
      submit: 'wallet' | 'land' = 'wallet',
    ) => sendAndConfirm({ rpc: sendRpc(), wallet: w, instructions, onStep: step, submit }),
    [],
  )

  /**
   * Sign-in challenge, wallet signature, one-time pass from the server, then
   * `[ed25519, commit_with_pass]`. `submit: 'land'` lands even a refused
   * commit on chain (the double-commit demo).
   */
  const commit = useCallback(
    (level: number, submit: 'wallet' | 'land' = 'wallet') =>
      run('commit', async (w, step) => {
        if (mode === 'watch') throw new Error('Watch mode: committing needs a Seeker or a devnet Judge pass')
        step('signing_in')
        const ch = await api.challenge(w.address)
        const sig = getBase58Decoder().decode(await signText(ch.message))
        step('getting_pass')
        const pass =
          mode === 'seeker' && seeker.kind === 'seeker_verified'
            ? await api.seekerPass({
                wallet: w.address,
                nonce: ch.nonce,
                signature: sig,
                launch: launchAddress,
                sgtMint: seeker.sgtMint,
              })
            : await api.judgePass({
                wallet: w.address,
                nonce: ch.nonce,
                signature: sig,
                launch: launchAddress,
                code: judgeCode ?? '',
              })
        const ixs = await buildCommitWithPassIxs({
          programId: PROGRAM_ID,
          buyer: w.address,
          launch: launchAddress,
          level,
          pass,
        })
        const commitSummary = {
          level,
          coins: levelAmount(launch.perPhoneCap, level),
          depositLamports: depositForLevel(launch.perPhoneCap, level, launch.priceNum, launch.priceDen),
          passKind: pass.kind,
        }
        const rpcOpts = { rpcUrl: ENV_SOLANA_RPC, programId: PROGRAM_ID }
        const hadCommit =
          submit === 'wallet' ? !!(await fetchCommitRecord(rpcOpts, launchAddress, pass.mint).catch(() => null)) : true
        try {
          const { signature } = await send(w, step, ixs, submit)
          return { signature, commit: commitSummary }
        } catch (e) {
          // Some mobile wallets (notably Solflare) occasionally broadcast the
          // signed commit and drop the MWA callback on return, causing MWA to
          // report a cancellation or socket error. Check the chain before
          // claiming the commit was cancelled.
          if (submit === 'wallet' && !hadCommit && !explainError(e, 'commit').onChain) {
            step('confirming')
            for (const waitMs of [0, 1000, 2000]) {
              if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
              const landed = await fetchLandedCommit(rpcOpts, launchAddress, pass.mint).catch(() => null)
              if (landed && landed.record.buyer === w.address) {
                return { signature: landed.signature ?? '', commit: commitSummary }
              }
            }
          }
          throw e
        }
      }),
    [run, send, api, signText, mode, seeker, judgeCode, launchAddress, launch],
  )

  const needMint = () => {
    if (!commitMint) throw new Error('No commit found for this wallet')
    return commitMint
  }

  const simple =
    (action: ActionName, build: (w: SendWallet) => Promise<Awaited<ReturnType<typeof buildOpenPoolIxs>>>) => () =>
      run(action, async (w, step) => {
        step('building')
        return send(w, step, await build(w))
      })

  const base = { programId: PROGRAM_ID, launchAddress }
  const actions = {
    commit,
    failStuckLaunch: simple('fail_stuck_launch', async () => [
      buildFailStuckLaunchIx({ programId: PROGRAM_ID, launch: launchAddress }),
    ]),
    closeWindow: simple('close_window', async () => [
      buildCloseWindowIx({ programId: PROGRAM_ID, launch: launchAddress }),
    ]),
    openPool: simple('open_pool', (w) => buildOpenPoolIxs({ ...base, cranker: w.address, launch })),
    claimExcessRefund: simple('claim_excess_refund', async (w) => [
      await buildClaimExcessRefundIx({ ...base, buyer: w.address, sgtMint: needMint() }),
    ]),
    claim: simple('claim', async (w) => [
      await buildClaimIx({ ...base, buyer: w.address, launch, sgtMint: needMint() }),
    ]),
    refund: simple('refund', async (w) => [await buildRefundIx({ ...base, buyer: w.address, sgtMint: needMint() })]),
    closeCommit: simple('close_commit', async (w) => [
      await buildCloseCommitIx({ ...base, buyer: w.address, sgtMint: needMint() }),
    ]),
    claimCreatorProceeds: simple('claim_creator_proceeds', async (w) => [
      await buildClaimCreatorProceedsIx({ ...base, creator: w.address }),
    ]),
    reclaimFailed: simple('reclaim_failed', async (w) => [
      await buildReclaimFailedIx({ ...base, creator: w.address, launch }),
    ]),
  }

  return { state, wallet: wallet?.address ?? null, dismiss: () => setState(IDLE), ...actions }
}

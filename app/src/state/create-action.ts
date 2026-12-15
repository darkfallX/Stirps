// Create a launch from the app: an existing fixed-supply mint, or a new
// Token-2022 coin minted in the same transaction. The wallet is the only
// signer in both modes (the new mint is seeded from the wallet's address).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useCallback, useRef, useState } from 'react'
import {
  buildCreateLaunchIx,
  buildNewTokenLaunchIxs,
  fetchMintForLaunch,
  fetchRentExempt,
  launchAccounts,
  type LaunchParams,
  newMintFinalSpace,
} from '../solana/create-launch'
import { explorerTxUrl, sendAndConfirm, type SendStep } from '../solana/send'
import { isValidAddress } from '../solana/stirps'
import { type ActionFailure, mapError, sendRpc } from './actions'
import { PROGRAM_ID } from './launches'
import { ENV_SOLANA_RPC } from './session'

const rpcOptions = { rpcUrl: ENV_SOLANA_RPC }

export type CreateRequest =
  | { mode: 'new'; name: string; symbol: string; decimals: number; params: LaunchParams }
  | { mode: 'existing'; mint: string; tokenProgram: string; params: LaunchParams }

export interface CreateReceipt {
  launchAddress: string
  coinMint: string
  signature: string
  explorerUrl: string
  mode: CreateRequest['mode']
}

export interface CreateState {
  running: boolean
  step: SendStep | null
  receipt: CreateReceipt | null
  failure: ActionFailure | null
}

const IDLE: CreateState = { running: false, step: null, receipt: null, failure: null }

/** A pasted mint, checked the way the program will check it, plus the wallet's balance of it. */
export function useMintForLaunch(mint: string, wallet: string | null) {
  const valid = isValidAddress(mint.trim())
  return useQuery({
    queryKey: ['mint-for-launch', ENV_SOLANA_RPC, mint.trim(), wallet],
    enabled: valid,
    queryFn: () => fetchMintForLaunch(rpcOptions, mint.trim(), wallet),
    retry: 1,
    staleTime: 10_000,
  })
}

export function useCreateLaunch() {
  const mw = useMobileWallet()
  const qc = useQueryClient()
  const [state, setState] = useState<CreateState>(IDLE)
  const busy = useRef(false)

  const create = useCallback(
    async (req: CreateRequest): Promise<CreateReceipt | null> => {
      if (busy.current) return null
      busy.current = true
      setState({ ...IDLE, running: true, step: 'building' })
      try {
        const addr = mw.account?.address
        if (!addr) throw new Error('Connect a wallet first')
        const creator = String(addr)
        let coinMint: string
        let instructions
        if (req.mode === 'new') {
          const rent = await fetchRentExempt(rpcOptions, newMintFinalSpace(req.name.trim(), req.symbol.trim()))
          const built = await buildNewTokenLaunchIxs({
            programId: PROGRAM_ID,
            creator,
            name: req.name,
            symbol: req.symbol,
            decimals: req.decimals,
            params: req.params,
            mintRentLamports: rent,
          })
          coinMint = built.mint
          instructions = built.instructions
        } else {
          coinMint = req.mint
          instructions = [
            await buildCreateLaunchIx({
              programId: PROGRAM_ID,
              creator,
              coinMint: req.mint,
              coinTokenProgram: req.tokenProgram,
              params: req.params,
            }),
          ]
        }
        const { launch } = await launchAccounts(PROGRAM_ID, creator, req.params.launchId)
        const { signature } = await sendAndConfirm({
          rpc: sendRpc(),
          wallet: {
            address: creator,
            signAndSendTransactions: (tx, slot) => mw.signAndSendTransactions(tx, slot),
            signTransactions: (tx) => mw.signTransactions(tx),
          },
          instructions,
          onStep: (step) => setState((p) => ({ ...p, step })),
        })
        const receipt: CreateReceipt = {
          launchAddress: launch,
          coinMint,
          signature,
          explorerUrl: explorerTxUrl(signature, ENV_SOLANA_RPC),
          mode: req.mode,
        }
        setState({ ...IDLE, receipt })
        return receipt
      } catch (e) {
        setState({ ...IDLE, failure: mapError(e, 'create_launch') })
        return null
      } finally {
        busy.current = false
        void Promise.all(
          [['launches'], ['balance'], ['mint-for-launch']].map((queryKey) => qc.invalidateQueries({ queryKey })),
        )
      }
    },
    [mw, qc],
  )

  return { state, create, reset: () => setState(IDLE) }
}

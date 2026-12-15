// Build, sign (Mobile Wallet Adapter) and confirm one Stirps transaction.
// No React Native imports: the wallet and the RPC are passed in, so this runs
// under Node tests with stubs (send.test.ts).
import {
  address,
  appendTransactionMessageInstructions,
  type Base64EncodedWireTransaction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Signature,
  type SignatureBytes,
  type Transaction,
} from '@solana/kit'

/** The few RPC methods we use, typed loosely enough that kit's Rpc and a test stub both fit. */
export interface SendRpc {
  getLatestBlockhash(config?: { commitment?: 'confirmed' }): {
    send(): Promise<{ context: { slot: bigint }; value: { blockhash: Blockhash; lastValidBlockHeight: bigint } }>
  }
  getSignatureStatuses(signatures: Signature[]): {
    send(): Promise<{
      value: readonly ({ confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null; err: unknown } | null)[]
    }>
  }
  getBlockHeight(config?: { commitment?: 'confirmed' }): { send(): Promise<bigint> }
  sendTransaction(
    wire: Base64EncodedWireTransaction,
    config: { encoding: 'base64'; skipPreflight: boolean; maxRetries?: bigint },
  ): { send(): Promise<Signature> }
}

/** The two Mobile Wallet Adapter calls we use (wallet-ui's useMobileWallet). */
export interface SendWallet {
  address: string
  signAndSendTransactions(tx: Transaction, minContextSlot: bigint): Promise<SignatureBytes>
  signTransactions(tx: Transaction): Promise<Transaction>
}

export type SendStep = 'building' | 'wallet' | 'confirming'

/** The transaction landed and the chain refused it. Carries the signature so the refusal can be opened in an explorer. */
export class OnChainError extends Error {
  readonly signature: string
  readonly err: unknown
  constructor(signature: string, err: unknown) {
    super(
      `Transaction ${signature} failed on chain: ${JSON.stringify(err, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`,
    )
    this.name = 'OnChainError'
    this.signature = signature
    this.err = err
  }
}

export class ConfirmTimeoutError extends Error {
  readonly signature: string
  constructor(signature: string, expired: boolean) {
    super(
      expired
        ? 'Blockhash not found: the transaction expired before it landed'
        : `Not confirmed yet. Check ${signature} in an explorer`,
    )
    this.name = 'ConfirmTimeoutError'
    this.signature = signature
  }
}

export async function buildTransaction(rpc: SendRpc, feePayer: string, instructions: Instruction[]) {
  const { context, value } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  const message = pipe(
    createTransactionMessage({ version: 'legacy' }),
    (m) => setTransactionMessageFeePayer(address(feePayer), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(value, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  )
  return {
    transaction: compileTransaction(message),
    minContextSlot: context.slot,
    lastValidBlockHeight: value.lastValidBlockHeight,
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Polls getSignatureStatuses until confirmed. Throws OnChainError if it landed and failed. */
export async function confirmSignature(
  rpc: SendRpc,
  signature: string,
  opts: { lastValidBlockHeight: bigint; pollMs?: number; timeoutMs?: number },
): Promise<void> {
  const pollMs = opts.pollMs ?? 800
  const deadline = Date.now() + (opts.timeoutMs ?? 90_000)
  const sig = signature as Signature
  for (;;) {
    const { value } = await rpc.getSignatureStatuses([sig]).send()
    const s = value[0]
    if (s?.err) throw new OnChainError(signature, s.err)
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return
    if (!s) {
      const height = await rpc.getBlockHeight({ commitment: 'confirmed' }).send()
      if (height > opts.lastValidBlockHeight) throw new ConfirmTimeoutError(signature, true)
    }
    if (Date.now() > deadline) throw new ConfirmTimeoutError(signature, false)
    await sleep(pollMs)
  }
}

export interface SendOptions {
  rpc: SendRpc
  wallet: SendWallet
  instructions: Instruction[]
  onStep?: (step: SendStep) => void
  /**
   * 'wallet' (default): the wallet signs and submits (MWA sign_and_send). A
   * transaction that fails simulation is refused by the wallet and never lands.
   * 'land': the wallet only signs, and we submit with skipPreflight so a
   * transaction the program refuses still lands, failed, with a signature
   * anyone can open in an explorer. Used for the live double-commit demo.
   */
  submit?: 'wallet' | 'land'
  pollMs?: number
  timeoutMs?: number
}

export async function sendAndConfirm(o: SendOptions): Promise<{ signature: string }> {
  o.onStep?.('building')
  const { transaction, minContextSlot, lastValidBlockHeight } = await buildTransaction(
    o.rpc,
    o.wallet.address,
    o.instructions,
  )
  o.onStep?.('wallet')
  let signature: string
  if (o.submit === 'land') {
    const signed = await o.wallet.signTransactions(transaction)
    signature = getSignatureFromTransaction(signed)
    await o.rpc
      .sendTransaction(getBase64EncodedWireTransaction(signed), {
        encoding: 'base64',
        skipPreflight: true,
        maxRetries: 3n,
      })
      .send()
  } else {
    signature = getBase58Decoder().decode(await o.wallet.signAndSendTransactions(transaction, minContextSlot))
  }
  o.onStep?.('confirming')
  await confirmSignature(o.rpc, signature, { lastValidBlockHeight, pollMs: o.pollMs, timeoutMs: o.timeoutMs })
  return { signature }
}

/** Solana Explorer link for the RPC the app talks to (devnet, mainnet or a custom URL). */
export function explorerTxUrl(signature: string, rpcUrl: string): string {
  return explorerUrl('tx', signature, rpcUrl)
}

/** Explorer link for an account. Pass `'mainnet'` for mainnet coins from the Sniper Board. */
export function explorerAddressUrl(addr: string, rpcUrl: string | 'mainnet'): string {
  return explorerUrl('address', addr, rpcUrl)
}

function explorerUrl(kind: 'tx' | 'address', id: string, rpcUrl: string): string {
  const base = `https://explorer.solana.com/${kind}/${id}`
  if (/devnet/i.test(rpcUrl)) return `${base}?cluster=devnet`
  if (/mainnet/i.test(rpcUrl)) return base
  return `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}`
}

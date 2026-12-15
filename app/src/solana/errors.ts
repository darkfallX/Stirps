// Turns whatever a send failed with (a wallet exception, a kit SolanaError
// from RPC preflight, a raw TransactionError from getSignatureStatuses, or a
// plain log string) into one honest line for the person holding the phone.
// Program error names and messages come from the IDL (program-errors.ts,
// generated; errors.test.ts fails if it drifts).
import {
  getSolanaErrorFromTransactionError,
  isSolanaError,
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  SOLANA_ERROR__INSTRUCTION_ERROR__INSUFFICIENT_FUNDS,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
} from '@solana/kit'
import { PROGRAM_ERRORS } from './program-errors.ts'

export type ErrorKind =
  | 'cancelled'
  | 'already_committed'
  | 'insufficient_sol'
  | 'pass_expired'
  | 'expired_blockhash'
  | 'program'
  | 'network'
  | 'unknown'

export interface ExplainedError {
  kind: ErrorKind
  /** One line for the UI. No arrows, no em dashes. */
  message: string
  /** True when the chain itself refused (a program or runtime error), not the wallet or the network. */
  onChain: boolean
  code?: number
  name?: string
}

export type ActionName =
  | 'create_launch'
  | 'commit'
  | 'close_window'
  | 'fail_stuck_launch'
  | 'open_pool'
  | 'claim_excess_refund'
  | 'claim'
  | 'refund'
  | 'close_commit'
  | 'claim_creator_proceeds'
  | 'reclaim_failed'

/** Human copy for the program errors a person can actually hit from the app. The rest fall back to the IDL message. */
const FRIENDLY: Record<string, string> = {
  WindowNotOpen: 'The commit window is not open',
  WindowNotEnded: 'The commit window has not ended yet',
  WrongState: 'This launch has moved on. Pull to refresh',
  AlreadyClaimed: 'Already claimed',
  NothingToClaim: 'Nothing to claim yet',
  NotCreator: 'Only the launch creator can do this',
  NotCommitOwner: 'This commit belongs to another wallet',
  CommitNotSettled: 'Claim your coins or refund first, then reclaim the rent',
  CoinHasMintAuthority: 'This coin still has a mint authority, so its supply is not fixed',
  CoinHasFreezeAuthority: 'This coin has a freeze authority, which could freeze buyers or the pool',
  CoinExtensionNotAllowed: 'This coin uses a Token-2022 extension that is not safe for a launch',
  PassWrongSigner: 'The pass was not signed by the Stirps pass signer',
  PassWrongMessage: 'The pass does not match this commit',
}

const CANCEL = /declin|reject|cancel|not signed|ERROR_NOT_SIGNED|ERROR_AUTHORIZATION_FAILED|user denied|dismiss/i
const INSUFFICIENT =
  /insufficient (funds|lamports)|no record of a prior credit|InsufficientFundsForRent|insufficient funds for rent|InsufficientFundsForFee/i
const ALREADY_IN_USE = /already in use|AccountAlreadyInUse/i
const NETWORK = /network request failed|failed to fetch|could not reach|timed? ?out|ECONNREFUSED|ENOTFOUND/i
const BLOCKHASH = /blockhash not found|BlockhashNotFound|block height exceeded/i

interface Found {
  custom?: number
  index?: number
  insufficient?: boolean
  blockhash?: boolean
  text: string[]
}

function collect(err: unknown, out: Found, depth = 0): void {
  if (err == null || depth > 6) return
  if (typeof err === 'string') {
    if (err === 'BlockhashNotFound') out.blockhash = true
    out.text.push(err)
    return
  }
  if (typeof err !== 'object') return
  // A raw TransactionError, as getSignatureStatuses returns it.
  if ('InstructionError' in err || 'InsufficientFundsForRent' in err || 'InsufficientFundsForFee' in err) {
    try {
      collect(getSolanaErrorFromTransactionError(err as never), out, depth + 1)
    } catch {
      out.text.push(JSON.stringify(err))
    }
    return
  }
  if (isSolanaError(err)) {
    const ctx = err.context as Record<string, unknown>
    if (isSolanaError(err, SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM)) {
      out.custom = err.context.code
      out.index = err.context.index
    }
    if (
      isSolanaError(err, SOLANA_ERROR__INSTRUCTION_ERROR__INSUFFICIENT_FUNDS) ||
      isSolanaError(err, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE) ||
      isSolanaError(err, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT)
    ) {
      out.insufficient = true
    }
    if (isSolanaError(err, SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND)) out.blockhash = true
    if (Array.isArray(ctx.logs))
      out.text.push(...(ctx.logs as unknown[]).filter((l): l is string => typeof l === 'string'))
  }
  const e = err as { message?: unknown; cause?: unknown; logs?: unknown; err?: unknown }
  if (typeof e.message === 'string') out.text.push(e.message)
  if (Array.isArray(e.logs)) out.text.push(...e.logs.filter((l): l is string => typeof l === 'string'))
  if (e.err) collect(e.err, out, depth + 1)
  if (e.cause) collect(e.cause, out, depth + 1)
}

function customFromText(text: string): number | undefined {
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text)
  if (hex?.[1]) return parseInt(hex[1], 16)
  const anchor = /Error Number: (\d+)/.exec(text)
  if (anchor?.[1]) return Number(anchor[1])
  const json = /"Custom"\s*:\s*(\d+)/.exec(text)
  if (json?.[1]) return Number(json[1])
  return undefined
}

export function explainError(err: unknown, action?: ActionName): ExplainedError {
  const f: Found = { text: [] }
  collect(err, f)
  const text = f.text.join('\n')
  const code = f.custom ?? customFromText(text)

  // The wallet said no. Nothing reached the chain.
  if (code === undefined && CANCEL.test(text))
    return { kind: 'cancelled', message: 'Signing cancelled in wallet', onChain: false }

  // The commit record PDA already exists: the system program refuses the
  // allocation with Custom(0) AccountAlreadyInUse.
  if ((action === 'commit' && code === 0) || ALREADY_IN_USE.test(text)) {
    return {
      kind: 'already_committed',
      message: 'Refused on chain · This phone already committed to this launch',
      onChain: true,
      code,
      name: 'AccountAlreadyInUse',
    }
  }

  // System program Custom(1) is ResultWithNegativeLamports: the transfer needed more SOL than the wallet holds.
  if (f.insufficient || code === 1 || INSUFFICIENT.test(text)) {
    return {
      kind: 'insufficient_sol',
      message: 'Not enough devnet SOL for this deposit and account rent',
      onChain: true,
    }
  }

  if (code !== undefined && PROGRAM_ERRORS[code]) {
    const { name, msg } = PROGRAM_ERRORS[code]
    if (name === 'PassExpired')
      return {
        kind: 'pass_expired',
        message: 'Pass expired · tap commit again for a fresh pass',
        onChain: true,
        code,
        name,
      }
    return { kind: 'program', message: `Refused on chain · ${FRIENDLY[name] ?? msg}`, onChain: true, code, name }
  }
  if (code !== undefined) return { kind: 'program', message: `Refused on chain · error ${code}`, onChain: true, code }

  if (f.blockhash || BLOCKHASH.test(text))
    return { kind: 'expired_blockhash', message: 'The transaction expired before it landed. Try again', onChain: false }
  if (NETWORK.test(text))
    return { kind: 'network', message: 'Could not reach Solana. Check your connection and try again', onChain: false }

  const first = f.text.find((t) => t.trim().length > 0)?.trim()
  return { kind: 'unknown', message: first ? first.slice(0, 160) : 'Something went wrong', onChain: false }
}

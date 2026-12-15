import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  getSolanaErrorFromTransactionError,
  SolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from '@solana/kit'
import { explainError } from './errors.ts'
import { PROGRAM_ERRORS } from './program-errors.ts'

const IDL = JSON.parse(readFileSync(new URL('../../../anchor/idl/stirps.devnet.json', import.meta.url), 'utf8')) as {
  errors: { code: number; name: string; msg: string }[]
}
const codeOf = (name: string) => IDL.errors.find((e) => e.name === name)?.code as number

test('generated error table equals the IDL (rerun scripts/gen-errors.mjs if this fails)', () => {
  assert.equal(Object.keys(PROGRAM_ERRORS).length, IDL.errors.length)
  for (const e of IDL.errors) assert.deepEqual(PROGRAM_ERRORS[e.code], { name: e.name, msg: e.msg })
})

// The exact log line the validator suite matched on a second commit (stirps.test.mjs).
const SECOND_COMMIT_LOGS = [
  'Program muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy invoke [1]',
  'Program log: Instruction: CommitWithPass',
  'Program 11111111111111111111111111111111 invoke [2]',
  'Allocate: account Address { address: 7xKX, base: None } already in use',
  'Program 11111111111111111111111111111111 failed: custom program error: 0x0',
  'Program muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy failed: custom program error: 0x0',
]

test('second commit: wallet preflight string', () => {
  const e = explainError(
    new Error(
      `Transaction simulation failed: Error processing Instruction 1: custom program error: 0x0\n${SECOND_COMMIT_LOGS.join('\n')}`,
    ),
    'commit',
  )
  assert.equal(e.kind, 'already_committed')
  assert.equal(e.message, 'Refused on chain · This phone already committed to this launch')
  assert.equal(e.onChain, true)
})

test('second commit: landed transaction status err (Custom 0 on the commit instruction)', () => {
  const e = explainError({ InstructionError: [1, { Custom: 0 }] }, 'commit')
  assert.equal(e.kind, 'already_committed')
})

test('second commit: kit preflight SolanaError with logs and cause', () => {
  const cause = getSolanaErrorFromTransactionError({ InstructionError: [1, { Custom: 0 }] })
  const err = new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, {
    accounts: null,
    innerInstructions: null,
    loadedAccountsDataSize: undefined,
    logs: SECOND_COMMIT_LOGS,
    replacementBlockhash: null,
    returnData: null,
    unitsConsumed: 5000n,
    cause,
  } as never)
  assert.equal(explainError(err, 'commit').kind, 'already_committed')
})

test('Custom 0 outside a commit is not called a double commit', () => {
  assert.notEqual(explainError({ InstructionError: [0, { Custom: 0 }] }, 'claim').kind, 'already_committed')
})

test('wallet cancel', () => {
  for (const m of [
    'User declined the request',
    'Transaction rejected by user',
    'ERROR_NOT_SIGNED',
    'Request cancelled',
    'ERROR_AUTHORIZATION_FAILED',
  ]) {
    const e = explainError(new Error(m), 'commit')
    assert.equal(e.kind, 'cancelled', m)
    assert.equal(e.message, 'Signing cancelled in wallet')
    assert.equal(e.onChain, false)
  }
})

test('insufficient SOL in every shape', () => {
  const shapes: unknown[] = [
    { InstructionError: [1, { Custom: 1 }] },
    'InsufficientFundsForRent',
    { InsufficientFundsForRent: { account_index: 0 } },
    new Error('Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.'),
    new Error('Transfer: insufficient lamports 1000, need 50000000'),
    { InstructionError: [1, 'InsufficientFunds'] },
  ]
  for (const s of shapes) {
    const e = explainError(s, 'commit')
    assert.equal(e.kind, 'insufficient_sol', JSON.stringify(s))
    assert.equal(e.message, 'Not enough devnet SOL for this deposit and account rent')
  }
})

test('expired pass, from status, hex log and Anchor log', () => {
  const n = codeOf('PassExpired')
  for (const s of [
    { InstructionError: [1, { Custom: n }] },
    new Error(`custom program error: 0x${n.toString(16)}`),
    new Error(`AnchorError occurred. Error Code: PassExpired. Error Number: ${n}. Error Message: Pass has expired.`),
  ]) {
    const e = explainError(s, 'commit')
    assert.equal(e.kind, 'pass_expired')
    assert.equal(e.message, 'Pass expired · tap commit again for a fresh pass')
    assert.equal(e.name, 'PassExpired')
  }
})

test('every IDL error decodes to its name and a Refused on chain line', () => {
  for (const { code, name } of IDL.errors) {
    const e = explainError({ InstructionError: [0, { Custom: code }] }, 'claim')
    assert.equal(e.code, code)
    assert.equal(e.name, name)
    assert.equal(e.onChain, true)
    if (name !== 'PassExpired') assert.match(e.message, /^Refused on chain · /)
    assert.doesNotMatch(e.message, /—|->|→/)
  }
})

test('friendly copy for errors a person can hit', () => {
  assert.equal(
    explainError({ InstructionError: [0, { Custom: codeOf('CommitNotSettled') }] }, 'close_commit').message,
    'Refused on chain · Claim your coins or refund first, then reclaim the rent',
  )
  assert.equal(
    explainError({ InstructionError: [0, { Custom: codeOf('WindowNotEnded') }] }, 'close_window').message,
    'Refused on chain · The commit window has not ended yet',
  )
})

test('a cancel word inside program logs does not hide the program error', () => {
  const e = explainError(
    new Error(`custom program error: 0x${codeOf('NotCreator').toString(16)} (rejected)`),
    'claim_creator_proceeds',
  )
  assert.equal(e.name, 'NotCreator')
})

test('network, expired blockhash and unknown', () => {
  assert.equal(explainError(new TypeError('Network request failed')).kind, 'network')
  assert.equal(explainError('BlockhashNotFound').kind, 'expired_blockhash')
  assert.equal(explainError(new Error('Blockhash not found')).kind, 'expired_blockhash')
  const u = explainError(new Error('weird'))
  assert.equal(u.kind, 'unknown')
  assert.equal(u.message, 'weird')
  assert.equal(explainError(undefined).message, 'Something went wrong')
})

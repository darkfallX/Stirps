// sendAndConfirm with a stub RPC and a stub wallet that really signs (Node Ed25519),
// so the signature the app reports is the one inside the wire bytes.
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as edSign } from 'node:crypto'
import { test } from 'node:test'
import {
  type Base64EncodedWireTransaction,
  type Blockhash,
  getAddressDecoder,
  getBase58Decoder,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type Signature,
  type SignatureBytes,
  type Transaction,
} from '@solana/kit'
import { buildCloseWindowIx } from './tx.ts'
import {
  buildTransaction,
  ConfirmTimeoutError,
  confirmSignature,
  explorerAddressUrl,
  explorerTxUrl,
  OnChainError,
  sendAndConfirm,
  type SendRpc,
  type SendWallet,
} from './send.ts'
import { explainError } from './errors.ts'

const PROGRAM = 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy'
const LAUNCH = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N' as Blockhash

function keypair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  const address = getAddressDecoder().decode(Uint8Array.from(der.subarray(der.length - 32)))
  return { address, sign: (m: Uint8Array) => Uint8Array.from(edSign(null, m, privateKey)) }
}

function signTx(kp: ReturnType<typeof keypair>, tx: Transaction): Transaction {
  return {
    ...tx,
    signatures: { ...tx.signatures, [kp.address]: kp.sign(Uint8Array.from(tx.messageBytes)) as SignatureBytes },
  }
}

type Status = { confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null; err: unknown } | null
function stubRpc(statuses: Status[], opts: { height?: bigint } = {}) {
  const calls = { statuses: 0, sent: [] as { wire: string; skipPreflight: boolean }[] }
  const rpc: SendRpc = {
    getLatestBlockhash: () => ({
      send: async () => ({ context: { slot: 42n }, value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1000n } }),
    }),
    getSignatureStatuses: () => ({
      send: async () => ({ value: [statuses[Math.min(calls.statuses++, statuses.length - 1)] ?? null] }),
    }),
    getBlockHeight: () => ({ send: async () => opts.height ?? 10n }),
    sendTransaction: (wire: Base64EncodedWireTransaction, cfg: { skipPreflight: boolean }) => ({
      send: async () => {
        calls.sent.push({ wire, skipPreflight: cfg.skipPreflight })
        return 'unused' as Signature
      },
    }),
  }
  return { rpc, calls }
}

function stubWallet(kp: ReturnType<typeof keypair>) {
  const calls = { signAndSend: [] as { tx: Transaction; slot: bigint }[], signOnly: 0 }
  const wallet: SendWallet = {
    address: kp.address,
    signAndSendTransactions: async (tx, slot) => {
      calls.signAndSend.push({ tx, slot })
      const signed = signTx(kp, tx)
      return signed.signatures[kp.address] as SignatureBytes
    },
    signTransactions: async (tx) => {
      calls.signOnly++
      return signTx(kp, tx)
    },
  }
  return { wallet, calls }
}

test('buildTransaction: legacy, fee payer is the wallet, blockhash and slot from the RPC', async () => {
  const kp = keypair()
  const { rpc } = stubRpc([])
  const { transaction, minContextSlot, lastValidBlockHeight } = await buildTransaction(rpc, kp.address, [
    buildCloseWindowIx({ programId: PROGRAM, launch: LAUNCH }),
  ])
  assert.equal(minContextSlot, 42n)
  assert.equal(lastValidBlockHeight, 1000n)
  assert.deepEqual(Object.keys(transaction.signatures), [kp.address], 'one signer slot: the wallet as fee payer')
  const msg = Uint8Array.from(transaction.messageBytes)
  assert.ok(msg[0] !== undefined && (msg[0] & 0x80) === 0, 'legacy message (no version prefix)')
  assert.equal(msg[0], 1, 'one required signature')
})

test('confirmSignature: processed, then confirmed', async () => {
  const { rpc, calls } = stubRpc([
    null,
    { confirmationStatus: 'processed', err: null },
    { confirmationStatus: 'confirmed', err: null },
  ])
  await confirmSignature(rpc, 'sig', { lastValidBlockHeight: 1000n, pollMs: 1 })
  assert.equal(calls.statuses, 3)
})

test('confirmSignature: landed and failed throws OnChainError with the signature', async () => {
  const { rpc } = stubRpc([{ confirmationStatus: 'confirmed', err: { InstructionError: [1, { Custom: 0 }] } }])
  await assert.rejects(confirmSignature(rpc, 'sigX', { lastValidBlockHeight: 1000n, pollMs: 1 }), (e: unknown) => {
    assert.ok(e instanceof OnChainError)
    assert.equal(e.signature, 'sigX')
    assert.equal(explainError(e, 'commit').kind, 'already_committed')
    return true
  })
})

test('confirmSignature: blockhash expired while unseen', async () => {
  const { rpc } = stubRpc([null], { height: 1001n })
  await assert.rejects(confirmSignature(rpc, 's', { lastValidBlockHeight: 1000n, pollMs: 1 }), (e: unknown) => {
    assert.ok(e instanceof ConfirmTimeoutError)
    assert.equal(explainError(e).kind, 'expired_blockhash')
    return true
  })
})

test('confirmSignature: times out', async () => {
  const { rpc } = stubRpc([{ confirmationStatus: 'processed', err: null }])
  await assert.rejects(
    confirmSignature(rpc, 's', { lastValidBlockHeight: 1000n, pollMs: 1, timeoutMs: 20 }),
    ConfirmTimeoutError,
  )
})

test("sendAndConfirm 'wallet': MWA sign_and_send with minContextSlot, signature decoded to base58", async () => {
  const kp = keypair()
  const { rpc, calls: rc } = stubRpc([{ confirmationStatus: 'confirmed', err: null }])
  const { wallet, calls } = stubWallet(kp)
  const steps: string[] = []
  const { signature } = await sendAndConfirm({
    rpc,
    wallet,
    instructions: [buildCloseWindowIx({ programId: PROGRAM, launch: LAUNCH })],
    onStep: (s) => steps.push(s),
    pollMs: 1,
  })
  assert.deepEqual(steps, ['building', 'wallet', 'confirming'])
  assert.equal(calls.signAndSend.length, 1)
  assert.equal(calls.signAndSend[0]?.slot, 42n)
  assert.equal(rc.sent.length, 0, 'the wallet submits, not the app')
  const expected = getSignatureFromTransaction(signTx(kp, calls.signAndSend[0]!.tx))
  assert.equal(signature, expected)
  assert.equal(signature, getBase58Decoder().decode(kp.sign(Uint8Array.from(calls.signAndSend[0]!.tx.messageBytes))))
})

test("sendAndConfirm 'land': wallet signs only, app submits with skipPreflight, refusal lands with its signature", async () => {
  const kp = keypair()
  const { rpc, calls: rc } = stubRpc([
    null,
    { confirmationStatus: 'confirmed', err: { InstructionError: [1, { Custom: 0 }] } },
  ])
  const { wallet, calls } = stubWallet(kp)
  let landedSig = ''
  await assert.rejects(
    sendAndConfirm({
      rpc,
      wallet,
      instructions: [buildCloseWindowIx({ programId: PROGRAM, launch: LAUNCH })],
      submit: 'land',
      pollMs: 1,
    }),
    (e: unknown) => {
      assert.ok(e instanceof OnChainError)
      landedSig = e.signature
      return true
    },
  )
  assert.equal(calls.signOnly, 1)
  assert.equal(calls.signAndSend.length, 0)
  assert.equal(rc.sent.length, 1)
  assert.equal(rc.sent[0]?.skipPreflight, true)
  const sent = getTransactionDecoder().decode(getBase64Encoder().encode(rc.sent[0]!.wire))
  assert.equal(getSignatureFromTransaction(sent), landedSig, 'the reported signature is the one in the submitted bytes')
})

test('sendAndConfirm: a wallet cancel surfaces before anything is submitted', async () => {
  const kp = keypair()
  const { rpc, calls: rc } = stubRpc([])
  const wallet: SendWallet = {
    address: kp.address,
    signAndSendTransactions: async () => {
      throw new Error('User declined the request')
    },
    signTransactions: async () => {
      throw new Error('User declined the request')
    },
  }
  for (const submit of ['wallet', 'land'] as const) {
    await assert.rejects(
      sendAndConfirm({
        rpc,
        wallet,
        instructions: [buildCloseWindowIx({ programId: PROGRAM, launch: LAUNCH })],
        submit,
      }),
      (e: unknown) => explainError(e).kind === 'cancelled',
    )
  }
  assert.equal(rc.sent.length, 0)
  assert.equal(rc.statuses, 0)
})

test('explorerTxUrl', () => {
  assert.equal(
    explorerTxUrl('abc', 'https://api.devnet.solana.com'),
    'https://explorer.solana.com/tx/abc?cluster=devnet',
  )
  assert.equal(explorerTxUrl('abc', 'https://api.mainnet-beta.solana.com'), 'https://explorer.solana.com/tx/abc')
  assert.equal(
    explorerTxUrl('abc', 'http://127.0.0.1:8899'),
    'https://explorer.solana.com/tx/abc?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899',
  )
  assert.equal(
    explorerAddressUrl('Pool1', 'https://api.devnet.solana.com'),
    'https://explorer.solana.com/address/Pool1?cluster=devnet',
  )
  assert.equal(explorerAddressUrl('Mint1', 'mainnet'), 'https://explorer.solana.com/address/Mint1')
})

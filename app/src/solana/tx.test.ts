// Every app instruction builder, checked two ways:
//   1. against anchor/idl/stirps.devnet.json (discriminator, account count,
//      writable and signer flags), and
//   2. byte for byte against anchor/tests/integration/lib.mjs, the builders
//      that passed the live-validator suite with the real Raydium CPMM.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountRole, type Instruction } from '@solana/kit'
import {
  buildClaimCreatorProceedsIx,
  buildClaimExcessRefundIx,
  buildClaimIx,
  buildCloseCommitIx,
  buildCloseWindowIx,
  buildFailStuckLaunchIx,
  buildCommitWithPassIxs,
  buildComputeUnitLimitIx,
  buildEd25519VerifyIx,
  buildOpenPoolIxs,
  buildReclaimFailedIx,
  buildRefundIx,
  checkPass,
  IX_DISCRIMINATOR,
  OPEN_POOL_CU_LIMIT,
  type PassLike,
  wsolIsToken0,
} from './tx.ts'

type IdlIx = {
  name: string
  discriminator: number[]
  accounts: { name: string; writable?: boolean; signer?: boolean }[]
}
const IDL = JSON.parse(readFileSync(new URL('../../../anchor/idl/stirps.devnet.json', import.meta.url), 'utf8')) as {
  address: string
  instructions: IdlIx[]
}
// A computed specifier keeps tsc from resolving the untyped .mjs.
const LIB_URL = new URL('../../../anchor/tests/integration/lib.mjs', import.meta.url).href
const L: any = await import(LIB_URL)

const P = L.STIRPS as string
const creator = L.keypairFromSeed(new Uint8Array(32).fill(3)).address as string
const buyer = L.keypairFromSeed(new Uint8Array(32).fill(4)).address as string
const signer = L.keypairFromSeed(new Uint8Array(32).fill(5))
const sgtMint = L.keypairFromSeed(new Uint8Array(32).fill(6)).address as string
const a = L.stirpsPdas(creator, 7n)
const launchKeys = (coinMint: string, coinTokenProgram: string) => ({ creator, coinMint, coinTokenProgram })

type Flat = { programId: string; keys: { address: string; signer: boolean; writable: boolean }[]; data: string }
const flatApp = (i: Instruction): Flat => ({
  programId: i.programAddress,
  keys: (i.accounts ?? []).map((m) => ({
    address: m.address,
    signer: m.role === AccountRole.READONLY_SIGNER || m.role === AccountRole.WRITABLE_SIGNER,
    writable: m.role === AccountRole.WRITABLE || m.role === AccountRole.WRITABLE_SIGNER,
  })),
  data: Buffer.from(i.data ?? []).toString('hex'),
})
const flatLib = (i: any): Flat => ({ programId: i.programId, keys: i.keys, data: Buffer.from(i.data).toString('hex') })

function matchesIdl(name: keyof typeof IX_DISCRIMINATOR, i: Instruction) {
  const spec = IDL.instructions.find((x) => x.name === name)
  assert.ok(spec, `IDL has ${name}`)
  assert.deepEqual([...IX_DISCRIMINATOR[name]], spec.discriminator, `${name} discriminator`)
  assert.deepEqual([...(i.data ?? []).slice(0, 8)], spec.discriminator, `${name} data starts with the discriminator`)
  const keys = flatApp(i).keys
  assert.equal(keys.length, spec.accounts.length, `${name} account count`)
  spec.accounts.forEach((acc, k) => {
    assert.equal(keys[k]?.writable, !!acc.writable, `${name}.${acc.name} writable`)
    assert.equal(keys[k]?.signer, !!acc.signer, `${name}.${acc.name} signer`)
  })
}

test('IDL address is the program the app targets', () => {
  assert.equal(IDL.address, P)
})

test('compute unit limit matches the validator suite', () => {
  assert.deepEqual(flatApp(buildComputeUnitLimitIx(400_000)), flatLib(L.computeLimit(400_000)))
  assert.deepEqual(flatApp(buildComputeUnitLimitIx(1)), flatLib(L.computeLimit(1)))
})

for (const judge of [false, true]) {
  test(`commit_with_pass (${judge ? 'judge' : 'seeker'} pass): [ed25519, commit] byte for byte`, async () => {
    const mint = judge ? L.judgePseudoMint('code-42') : sgtMint
    const expiry = 1_900_000_000
    const msg = L.passMessage({ judge, launch: a.launch, buyer, mint, expiry })
    const pass: PassLike = {
      kind: judge ? 'judge' : 'seeker',
      launch: a.launch,
      buyer,
      mint,
      expiry,
      messageBase64: Buffer.from(msg).toString('base64'),
      signatureBase64: Buffer.from(signer.sign(msg)).toString('base64'),
      signerPubkey: signer.address,
    }
    const [ed, commit] = await buildCommitWithPassIxs({ programId: P, buyer, launch: a.launch, level: 7, pass })
    assert.ok(ed && commit)
    assert.deepEqual(flatApp(ed), flatLib(L.ixEd25519(signer, msg)))
    assert.deepEqual(flatApp(commit), flatLib(L.ixCommitWithPass(buyer, a.launch, a.solVault, mint, 7, expiry, judge)))
    matchesIdl('commit_with_pass', commit)
  })
}

test('checkPass refuses a pass for another buyer, launch, program or a tampered message', () => {
  const expiry = 1_900_000_000
  const msg = L.passMessage({ judge: false, launch: a.launch, buyer, mint: sgtMint, expiry })
  const base: PassLike = {
    kind: 'seeker',
    launch: a.launch,
    buyer,
    mint: sgtMint,
    expiry,
    messageBase64: Buffer.from(msg).toString('base64'),
    signatureBase64: '',
    signerPubkey: signer.address,
  }
  assert.doesNotThrow(() => checkPass(base, { programId: P, launch: a.launch, buyer }))
  assert.throws(() => checkPass(base, { programId: P, launch: a.launch, buyer: creator }), /does not match/)
  assert.throws(() => checkPass(base, { programId: P, launch: a.saleVault, buyer }), /does not match/)
  assert.throws(() => checkPass(base, { programId: L.CPMM, launch: a.launch, buyer }), /does not match/)
  assert.throws(
    () => checkPass({ ...base, expiry: expiry + 1 }, { programId: P, launch: a.launch, buyer }),
    /does not match/,
  )
  assert.throws(
    () => checkPass({ ...base, kind: 'judge' }, { programId: P, launch: a.launch, buyer }),
    /does not match/,
  )
})

test('commit level outside 1..10 is refused before anything is built', async () => {
  const pass = {
    kind: 'seeker',
    launch: a.launch,
    buyer,
    mint: sgtMint,
    expiry: 1,
    messageBase64: '',
    signatureBase64: '',
    signerPubkey: signer.address,
  } as PassLike
  await assert.rejects(buildCommitWithPassIxs({ programId: P, buyer, launch: a.launch, level: 0, pass }), /1 to 10/)
  await assert.rejects(buildCommitWithPassIxs({ programId: P, buyer, launch: a.launch, level: 11, pass }), /1 to 10/)
})

test('ed25519 rejects wrong key or signature length', () => {
  assert.throws(() =>
    buildEd25519VerifyIx({ pubkey: new Uint8Array(31), signature: new Uint8Array(64), message: new Uint8Array(1) }),
  )
  assert.throws(() =>
    buildEd25519VerifyIx({ pubkey: new Uint8Array(32), signature: new Uint8Array(63), message: new Uint8Array(1) }),
  )
})

test('fail_stuck_launch byte for byte', () => {
  const i = buildFailStuckLaunchIx({ programId: P, launch: a.launch })
  assert.deepEqual(flatApp(i), flatLib(L.ixFailStuckLaunch(a.launch)))
  matchesIdl('fail_stuck_launch', i)
})

test('close_window byte for byte', () => {
  const i = buildCloseWindowIx({ programId: P, launch: a.launch })
  assert.deepEqual(flatApp(i), flatLib(L.ixCloseWindow(a.launch)))
  matchesIdl('close_window', i)
})

// '1111…2' sorts before WSOL, the ATA program id sorts after it: both Raydium
// token_0/token_1 orders are covered, on both token programs.
const LOW_MINT = '11111111111111111111111111111112'
const HIGH_MINT = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
for (const coinMint of [LOW_MINT, HIGH_MINT]) {
  for (const tp of [L.TOKEN, L.TOKEN_2022] as string[]) {
    test(`open_pool byte for byte (wsol token_0 = ${wsolIsToken0(coinMint)}, ${tp === L.TOKEN ? 'Token' : 'Token-2022'})`, async () => {
      const ixs = await buildOpenPoolIxs({
        programId: P,
        cranker: buyer,
        launchAddress: a.launch,
        launch: launchKeys(coinMint, tp),
      })
      assert.equal(ixs.length, 2)
      const [cu, open] = ixs as [Instruction, Instruction]
      assert.deepEqual(flatApp(cu), flatLib(L.computeLimit(OPEN_POOL_CU_LIMIT)))
      const lib = L.ixOpenPool(buyer, creator, coinMint, tp, a)
      assert.equal(lib.wsolFirst, wsolIsToken0(coinMint))
      assert.deepEqual(flatApp(open), flatLib(lib.ix))
      matchesIdl('open_pool', open)
    })
  }
}

test('both Raydium token orders are exercised', () => {
  assert.equal(wsolIsToken0(LOW_MINT), false)
  assert.equal(wsolIsToken0(HIGH_MINT), true)
})

test('claim_excess_refund byte for byte', async () => {
  const i = await buildClaimExcessRefundIx({ programId: P, buyer, launchAddress: a.launch, sgtMint })
  assert.deepEqual(flatApp(i), flatLib(L.ixClaimExcessRefund(buyer, a.launch, a.solVault, sgtMint)))
  matchesIdl('claim_excess_refund', i)
})

for (const tp of [L.TOKEN, L.TOKEN_2022] as string[]) {
  test(`claim byte for byte (${tp === L.TOKEN ? 'Token' : 'Token-2022'})`, async () => {
    const i = await buildClaimIx({
      programId: P,
      buyer,
      launchAddress: a.launch,
      launch: launchKeys(HIGH_MINT, tp),
      sgtMint,
    })
    assert.deepEqual(flatApp(i), flatLib(L.ixClaim(buyer, a.launch, a, sgtMint, HIGH_MINT, tp)))
    matchesIdl('claim', i)
  })
  test(`reclaim_failed byte for byte (${tp === L.TOKEN ? 'Token' : 'Token-2022'})`, async () => {
    const i = await buildReclaimFailedIx({
      programId: P,
      creator,
      launchAddress: a.launch,
      launch: launchKeys(LOW_MINT, tp),
    })
    assert.deepEqual(flatApp(i), flatLib(L.ixReclaimFailed(creator, a, LOW_MINT, tp)))
    matchesIdl('reclaim_failed', i)
  })
}

test('refund byte for byte', async () => {
  const i = await buildRefundIx({ programId: P, buyer, launchAddress: a.launch, sgtMint })
  assert.deepEqual(flatApp(i), flatLib(L.ixRefund(buyer, a.launch, a.solVault, sgtMint)))
  matchesIdl('refund', i)
})

test('close_commit byte for byte', async () => {
  const i = await buildCloseCommitIx({ programId: P, buyer, launchAddress: a.launch, sgtMint })
  assert.deepEqual(flatApp(i), flatLib(L.ixCloseCommit(buyer, a.launch, sgtMint)))
  matchesIdl('close_commit', i)
})

test('claim_creator_proceeds byte for byte', async () => {
  const i = await buildClaimCreatorProceedsIx({ programId: P, creator, launchAddress: a.launch })
  assert.deepEqual(flatApp(i), flatLib(L.ixClaimCreatorProceeds(creator, a)))
  matchesIdl('claim_creator_proceeds', i)
})

test('every hardcoded discriminator equals the IDL', () => {
  for (const [name, d] of Object.entries(IX_DISCRIMINATOR)) {
    assert.deepEqual([...d], IDL.instructions.find((x) => x.name === name)?.discriminator, name)
  }
})

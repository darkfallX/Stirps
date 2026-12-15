// Instruction builders for every Stirps action. No React Native imports.
// Byte-for-byte parity with anchor/tests/integration/lib.mjs (proven on a live
// validator against the real Raydium CPMM) and with anchor/idl/stirps.devnet.json
// is checked in tx.test.ts.
import {
  AccountRole,
  address,
  type Address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Instruction,
} from '@solana/kit'
import type { Launch } from './stirps.ts'
import {
  findCommitRecordPda,
  findConfigPda,
  findLaunchPda,
  findPoolPayerPda,
  findPoolStatePda,
  findSaleVaultPda,
  findSolVaultPda,
} from './stirps.ts'

export const SYSTEM_PROGRAM = '11111111111111111111111111111111'
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const ED25519_PROGRAM = 'Ed25519SigVerify111111111111111111111111111'
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111'
export const INSTRUCTIONS_SYSVAR = 'Sysvar1nstructions1111111111111111111111111'
export const RENT_SYSVAR = 'SysvarRent111111111111111111111111111111111'
export const NATIVE_MINT = 'So11111111111111111111111111111111111111112'
/** Raydium CPMM on devnet (verified on chain). */
export const RAYDIUM_CPMM_DEVNET = {
  program: 'DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb',
  ammConfig: '5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy',
  createPoolFee: '3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy',
} as const

/** open_pool measured 176,929 CU (classic) and 221,889 CU (Token-2022) on the validator. */
export const OPEN_POOL_CU_LIMIT = 400_000

/** `sha256("global:<name>")[..8]`, checked against the IDL in tx.test.ts. */
export const IX_DISCRIMINATOR = {
  commit_with_pass: [130, 28, 52, 125, 254, 158, 140, 91],
  close_window: [254, 46, 169, 88, 40, 214, 216, 17],
  fail_stuck_launch: [18, 229, 73, 104, 171, 151, 80, 144],
  open_pool: [96, 215, 110, 61, 1, 246, 205, 228],
  claim_excess_refund: [165, 252, 158, 194, 1, 214, 52, 132],
  claim: [62, 198, 214, 193, 213, 159, 108, 210],
  refund: [2, 96, 183, 251, 63, 208, 46, 46],
  close_commit: [10, 100, 166, 222, 189, 214, 149, 26],
  claim_creator_proceeds: [59, 176, 104, 251, 161, 177, 143, 57],
  reclaim_failed: [0, 121, 18, 19, 153, 212, 153, 98],
} as const

const R = (a: string) => ({ address: address(a), role: AccountRole.READONLY })
const W = (a: string) => ({ address: address(a), role: AccountRole.WRITABLE })
const S = (a: string) => ({ address: address(a), role: AccountRole.READONLY_SIGNER })
const SW = (a: string) => ({ address: address(a), role: AccountRole.WRITABLE_SIGNER })

function concat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p as ArrayLike<number>, at)
    at += p.length
  }
  return out
}
const u16le = (n: number) => Uint8Array.from([n & 0xff, (n >> 8) & 0xff])
const u32le = (n: number) => Uint8Array.from([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff])
const i64le = (n: bigint) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigInt64(0, n, true)
  return b
}
const enc = getAddressEncoder()
const keyBytes = (a: string) => enc.encode(address(a)) as Uint8Array

function ix(programId: string, accounts: Instruction['accounts'], data: Uint8Array): Instruction {
  return { programAddress: address(programId), accounts, data }
}

export async function findAta(owner: string, mint: string, tokenProgram: string): Promise<string> {
  const [a] = await getProgramDerivedAddress({
    programAddress: address(ASSOCIATED_TOKEN_PROGRAM),
    seeds: [keyBytes(owner), keyBytes(tokenProgram), keyBytes(mint)],
  })
  return a
}

// ------------------------------------------------------------------ generic instructions

export function buildComputeUnitLimitIx(units: number): Instruction {
  return ix(COMPUTE_BUDGET_PROGRAM, [], concat([2], u32le(units)))
}

/**
 * Ed25519 precompile instruction with one signature. All three instruction
 * indices are u16::MAX (data lives in this instruction), the layout the
 * program requires (stirps-core pass.rs). Offsets: header 16, pubkey 16..48,
 * signature 48..112, message from 112.
 */
export function buildEd25519VerifyIx({
  pubkey,
  signature,
  message,
}: {
  pubkey: Uint8Array
  signature: Uint8Array
  message: Uint8Array
}): Instruction {
  if (pubkey.length !== 32 || signature.length !== 64)
    throw new Error('Ed25519 pubkey must be 32 bytes and signature 64 bytes')
  const HERE = 0xffff
  const PUB = 16
  const SIG = 48
  const MSG = 112
  return ix(
    ED25519_PROGRAM,
    [],
    concat(
      [1, 0],
      u16le(SIG),
      u16le(HERE),
      u16le(PUB),
      u16le(HERE),
      u16le(MSG),
      u16le(message.length),
      u16le(HERE),
      pubkey,
      signature,
      message,
    ),
  )
}

// ------------------------------------------------------------------ passes

/** What the server returns from /api/pass/seeker or /api/pass/judge. */
export interface PassLike {
  kind: 'seeker' | 'judge'
  launch: string
  buyer: string
  mint: string
  expiry: number
  messageBase64: string
  signatureBase64: string
  signerPubkey: string
}

const b64 = (s: string) => Uint8Array.from(globalThis.atob(s), (c) => c.charCodeAt(0))

/**
 * Re-derives the pass bytes (stirps-core pass_message) from the fields and the
 * commit we're about to sign, and refuses to send anything that doesn't match.
 */
export function checkPass(pass: PassLike, expect: { programId: string; launch: string; buyer: string }): Uint8Array {
  const msg = b64(pass.messageBase64)
  const tag = new TextEncoder().encode(pass.kind === 'judge' ? 'STIRPS_JUDGE_V1' : 'STIRPS_PASS_V1')
  const want = concat(
    tag,
    keyBytes(expect.programId),
    [1],
    keyBytes(expect.launch),
    keyBytes(expect.buyer),
    keyBytes(pass.mint),
    i64le(BigInt(pass.expiry)),
  )
  if (msg.length !== want.length || msg.some((b, i) => b !== want[i])) {
    throw new Error('The pass from the server does not match this launch, wallet or program. Nothing was signed.')
  }
  if (pass.launch !== expect.launch || pass.buyer !== expect.buyer)
    throw new Error('The pass is for another launch or wallet.')
  return msg
}

/** `[ed25519Ix, commitWithPassIx]`, consecutive: the program reads the instruction right before it. */
export async function buildCommitWithPassIxs({
  programId,
  buyer,
  launch,
  level,
  pass,
}: {
  programId: string
  buyer: string
  launch: string
  level: number
  pass: PassLike
}): Promise<Instruction[]> {
  if (!Number.isInteger(level) || level < 1 || level > 10) throw new Error('Commit level must be 1 to 10')
  const message = checkPass(pass, { programId, launch, buyer })
  const ed = buildEd25519VerifyIx({
    pubkey: keyBytes(pass.signerPubkey),
    signature: b64(pass.signatureBase64),
    message,
  })
  const [config, solVault, record] = await Promise.all([
    findConfigPda(programId),
    findSolVaultPda(launch, programId),
    findCommitRecordPda(launch, pass.mint, programId),
  ])
  const commit = ix(
    programId,
    [
      SW(buyer),
      R(config.address),
      W(launch),
      W(record.address),
      W(solVault.address),
      R(INSTRUCTIONS_SYSVAR),
      R(SYSTEM_PROGRAM),
    ],
    concat(IX_DISCRIMINATOR.commit_with_pass, [level], keyBytes(pass.mint), i64le(BigInt(pass.expiry)), [
      pass.kind === 'judge' ? 1 : 0,
    ]),
  )
  return [ed, commit]
}

// ------------------------------------------------------------------ lifecycle

export function buildCloseWindowIx({ programId, launch }: { programId: string; launch: string }): Instruction {
  return ix(programId, [W(launch)], Uint8Array.from(IX_DISCRIMINATOR.close_window))
}

/**
 * Permissionless escape hatch: a Closed launch whose pool was never opened
 * within 3 days of window_end becomes Failed, so every buyer can refund.
 * Only the launch account; whoever sends it just pays the fee.
 */
export function buildFailStuckLaunchIx({ programId, launch }: { programId: string; launch: string }): Instruction {
  return ix(programId, [W(launch)], Uint8Array.from(IX_DISCRIMINATOR.fail_stuck_launch))
}

async function raydiumPdas(poolState: string, coinMint: string) {
  const p = address(RAYDIUM_CPMM_DEVNET.program)
  const ps = keyBytes(poolState)
  const pda = async (seeds: (string | Uint8Array)[]) =>
    (await getProgramDerivedAddress({ programAddress: p, seeds }))[0]
  const [authority, lpMint, coinVault, wsolVault, observation] = await Promise.all([
    pda(['vault_and_lp_mint_auth_seed']),
    pda(['pool_lp_mint', ps]),
    pda(['pool_vault', ps, keyBytes(coinMint)]),
    pda(['pool_vault', ps, keyBytes(NATIVE_MINT)]),
    pda(['observation', ps]),
  ])
  return { authority, lpMint, coinVault, wsolVault, observation }
}

/** True when WSOL sorts before the coin, i.e. Raydium's token_0 is WSOL. */
export function wsolIsToken0(coinMint: string): boolean {
  const a = keyBytes(NATIVE_MINT)
  const b = keyBytes(coinMint)
  for (let i = 0; i < 32; i++) if (a[i] !== b[i]) return (a[i] as number) < (b[i] as number)
  return false
}

type LaunchKeys = Pick<Launch, 'creator' | 'coinMint' | 'coinTokenProgram'>

/** `[computeUnitLimit(400k), openPool]`, with every Raydium CPMM account in canonical order. */
export async function buildOpenPoolIxs({
  programId,
  cranker,
  launchAddress,
  launch,
}: {
  programId: string
  cranker: string
  launchAddress: string
  launch: LaunchKeys
}): Promise<Instruction[]> {
  const [sale, sol, payer, state] = await Promise.all([
    findSaleVaultPda(launchAddress, programId),
    findSolVaultPda(launchAddress, programId),
    findPoolPayerPda(launchAddress, programId),
    findPoolStatePda(launchAddress, programId),
  ])
  const r = await raydiumPdas(state.address, launch.coinMint)
  const [payerWsol, payerCoin, payerLp, creatorCoin] = await Promise.all([
    findAta(payer.address, NATIVE_MINT, TOKEN_PROGRAM),
    findAta(payer.address, launch.coinMint, launch.coinTokenProgram),
    findAta(payer.address, r.lpMint, TOKEN_PROGRAM),
    findAta(launch.creator, launch.coinMint, launch.coinTokenProgram),
  ])
  const [vault0, vault1] = wsolIsToken0(launch.coinMint) ? [r.wsolVault, r.coinVault] : [r.coinVault, r.wsolVault]
  const open = ix(
    programId,
    [
      S(cranker),
      W(launchAddress),
      W(launch.coinMint),
      R(NATIVE_MINT),
      W(sale.address),
      W(sol.address),
      W(payer.address),
      W(state.address),
      W(payerWsol),
      W(payerCoin),
      W(payerLp),
      R(launch.creator),
      W(creatorCoin),
      R(RAYDIUM_CPMM_DEVNET.program),
      R(RAYDIUM_CPMM_DEVNET.ammConfig),
      R(r.authority),
      W(r.lpMint),
      W(vault0),
      W(vault1),
      W(r.observation),
      W(RAYDIUM_CPMM_DEVNET.createPoolFee),
      R(TOKEN_PROGRAM),
      R(launch.coinTokenProgram),
      R(ASSOCIATED_TOKEN_PROGRAM),
      R(SYSTEM_PROGRAM),
      R(RENT_SYSVAR),
    ],
    Uint8Array.from(IX_DISCRIMINATOR.open_pool),
  )
  return [buildComputeUnitLimitIx(OPEN_POOL_CU_LIMIT), open]
}

// ------------------------------------------------------------------ buyer and creator claims

export async function buildClaimExcessRefundIx({
  programId,
  buyer,
  launchAddress,
  sgtMint,
}: {
  programId: string
  buyer: string
  launchAddress: string
  sgtMint: string
}): Promise<Instruction> {
  const [record, sol] = await Promise.all([
    findCommitRecordPda(launchAddress, sgtMint, programId),
    findSolVaultPda(launchAddress, programId),
  ])
  return ix(
    programId,
    [SW(buyer), R(launchAddress), W(record.address), W(sol.address), R(SYSTEM_PROGRAM)],
    Uint8Array.from(IX_DISCRIMINATOR.claim_excess_refund),
  )
}

export async function buildClaimIx({
  programId,
  buyer,
  launchAddress,
  launch,
  sgtMint,
}: {
  programId: string
  buyer: string
  launchAddress: string
  launch: LaunchKeys
  sgtMint: string
}): Promise<Instruction> {
  const [record, sale, sol] = await Promise.all([
    findCommitRecordPda(launchAddress, sgtMint, programId),
    findSaleVaultPda(launchAddress, programId),
    findSolVaultPda(launchAddress, programId),
  ])
  const buyerAta = await findAta(buyer, launch.coinMint, launch.coinTokenProgram)
  return ix(
    programId,
    [
      SW(buyer),
      R(launchAddress),
      W(record.address),
      R(launch.coinMint),
      W(sale.address),
      W(buyerAta),
      W(sol.address),
      R(launch.coinTokenProgram),
      R(ASSOCIATED_TOKEN_PROGRAM),
      R(SYSTEM_PROGRAM),
    ],
    Uint8Array.from(IX_DISCRIMINATOR.claim),
  )
}

export async function buildRefundIx({
  programId,
  buyer,
  launchAddress,
  sgtMint,
}: {
  programId: string
  buyer: string
  launchAddress: string
  sgtMint: string
}): Promise<Instruction> {
  const [record, sol] = await Promise.all([
    findCommitRecordPda(launchAddress, sgtMint, programId),
    findSolVaultPda(launchAddress, programId),
  ])
  return ix(
    programId,
    [SW(buyer), R(launchAddress), W(record.address), W(sol.address), R(SYSTEM_PROGRAM)],
    Uint8Array.from(IX_DISCRIMINATOR.refund),
  )
}

export async function buildCloseCommitIx({
  programId,
  buyer,
  launchAddress,
  sgtMint,
}: {
  programId: string
  buyer: string
  launchAddress: string
  sgtMint: string
}): Promise<Instruction> {
  const record = await findCommitRecordPda(launchAddress, sgtMint, programId)
  return ix(programId, [SW(buyer), R(launchAddress), W(record.address)], Uint8Array.from(IX_DISCRIMINATOR.close_commit))
}

export async function buildClaimCreatorProceedsIx({
  programId,
  creator,
  launchAddress,
}: {
  programId: string
  creator: string
  launchAddress: string
}): Promise<Instruction> {
  const [sol, payer] = await Promise.all([
    findSolVaultPda(launchAddress, programId),
    findPoolPayerPda(launchAddress, programId),
  ])
  return ix(
    programId,
    [SW(creator), W(launchAddress), W(sol.address), W(payer.address), R(SYSTEM_PROGRAM)],
    Uint8Array.from(IX_DISCRIMINATOR.claim_creator_proceeds),
  )
}

export async function buildReclaimFailedIx({
  programId,
  creator,
  launchAddress,
  launch,
}: {
  programId: string
  creator: string
  launchAddress: string
  launch: LaunchKeys
}): Promise<Instruction> {
  const [sale, payer] = await Promise.all([
    findSaleVaultPda(launchAddress, programId),
    findPoolPayerPda(launchAddress, programId),
  ])
  const creatorAta = await findAta(creator, launch.coinMint, launch.coinTokenProgram)
  return ix(
    programId,
    [
      SW(creator),
      W(launchAddress),
      R(launch.coinMint),
      W(sale.address),
      W(creatorAta),
      W(payer.address),
      R(launch.coinTokenProgram),
      R(ASSOCIATED_TOKEN_PROGRAM),
      R(SYSTEM_PROGRAM),
    ],
    Uint8Array.from(IX_DISCRIMINATOR.reclaim_failed),
  )
}

/** Launch address from its creator and id (for callers that only have the account). */
export async function launchAddressOf(creator: string, launchId: bigint, programId: string): Promise<Address> {
  return address((await findLaunchPda(creator, launchId, programId)).address)
}

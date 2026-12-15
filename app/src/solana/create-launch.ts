// Create Launch: exact integer parameters from human inputs, every rule the
// program enforces checked before signing, a client mirror of the program's
// mint check, and the instructions for both modes. No React Native imports.
//
// Mode B ("new coin") creates the Token-2022 mint with CreateAccountWithSeed
// (base = the creator's wallet). The mint's address is derived from the
// wallet, so the wallet is the ONLY signer: no throwaway mint keypair, no
// partial signatures for a Mobile Wallet Adapter wallet to drop, and the normal
// sign-and-send path works. The instruction sequence is the one the seed
// script ran end to end against the real Raydium CPMM.
import { AccountRole, address, createAddressWithSeed, getAddressEncoder, type Instruction } from '@solana/kit'
import { minPoolCoinReserve } from './split.ts'
import {
  findLaunchPda,
  findPoolPayerPda,
  findPoolStatePda,
  findSaleVaultPda,
  findSolVaultPda,
  TOKEN_2022_PROGRAM,
} from './stirps.ts'
import { ASSOCIATED_TOKEN_PROGRAM, findAta, SYSTEM_PROGRAM } from './tx.ts'

export const CREATE_LAUNCH_DISCRIMINATOR = [239, 223, 255, 134, 39, 121, 127, 62] as const
/** `sha256("spl_token_metadata_interface:<name>")[..8]`, checked in the tests. */
export const TOKEN_METADATA_DISC = {
  initialize: [210, 225, 30, 162, 88, 184, 77, 141],
  updateAuthority: [215, 228, 166, 228, 84, 100, 86, 123],
} as const
/** The program's `MIN_POOL_RESERVE_LAMPORTS`: Raydium's pool fee and rent, leftover returned. */
export const POOL_RESERVE_LAMPORTS = 220_000_000n
export const MAX_U64 = (1n << 64n) - 1n
/** Mint with the MetadataPointer extension, before TokenMetadata is added. */
export const MINT_BASE_SPACE = 234

export type UnsoldPolicyName = 'ReturnToCreator' | 'Burn'

export interface LaunchParams {
  launchId: bigint
  coinsForSale: bigint
  poolCoins: bigint
  priceNum: bigint
  priceDen: bigint
  perPhoneCap: bigint
  windowStart: bigint
  windowEnd: bigint
  minRaiseLamports: bigint
  poolShareBps: number
  tgeUnlockBps: number
  vestingDurationSecs: bigint
  unsoldPolicy: UnsoldPolicyName
  poolReserveLamports: bigint
}

// ------------------------------------------------------------------ bytes

const enc = getAddressEncoder()
const key = (a: string) => enc.encode(address(a)) as Uint8Array
const R = (a: string) => ({ address: address(a), role: AccountRole.READONLY })
const W = (a: string) => ({ address: address(a), role: AccountRole.WRITABLE })
const S = (a: string) => ({ address: address(a), role: AccountRole.READONLY_SIGNER })
const SW = (a: string) => ({ address: address(a), role: AccountRole.WRITABLE_SIGNER })
function concat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
const le = (bytes: number, v: bigint, signed = false) => {
  const b = new Uint8Array(bytes)
  const dv = new DataView(b.buffer)
  if (bytes === 8) {
    if (signed) dv.setBigInt64(0, v, true)
    else dv.setBigUint64(0, v, true)
  } else if (bytes === 4) dv.setUint32(0, Number(v), true)
  else if (bytes === 2) dv.setUint16(0, Number(v), true)
  else b[0] = Number(v)
  return b
}
const utf8 = (s: string) => new TextEncoder().encode(s)
const borshString = (s: string) => concat(le(4, BigInt(utf8(s).length)), utf8(s))

/** Borsh `LaunchParams` (93 bytes), field order from the IDL. */
export function encodeLaunchParams(p: LaunchParams): Uint8Array {
  return concat(
    le(8, p.launchId),
    le(8, p.coinsForSale),
    le(8, p.poolCoins),
    le(8, p.priceNum),
    le(8, p.priceDen),
    le(8, p.perPhoneCap),
    le(8, p.windowStart, true),
    le(8, p.windowEnd, true),
    le(8, p.minRaiseLamports),
    le(2, BigInt(p.poolShareBps)),
    le(2, BigInt(p.tgeUnlockBps)),
    le(8, p.vestingDurationSecs, true),
    [p.unsoldPolicy === 'Burn' ? 1 : 0],
    le(8, p.poolReserveLamports),
  )
}

export async function launchAccounts(programId: string, creator: string, launchId: bigint) {
  const launch = (await findLaunchPda(creator, launchId, programId)).address
  const [sale, sol, payer, state] = await Promise.all([
    findSaleVaultPda(launch, programId),
    findSolVaultPda(launch, programId),
    findPoolPayerPda(launch, programId),
    findPoolStatePda(launch, programId),
  ])
  return { launch, saleVault: sale.address, solVault: sol.address, poolPayer: payer.address, poolState: state.address }
}

export async function buildCreateLaunchIx(o: {
  programId: string
  creator: string
  coinMint: string
  coinTokenProgram: string
  params: LaunchParams
}): Promise<Instruction> {
  const a = await launchAccounts(o.programId, o.creator, o.params.launchId)
  const creatorAta = await findAta(o.creator, o.coinMint, o.coinTokenProgram)
  return {
    programAddress: address(o.programId),
    accounts: [
      SW(o.creator),
      W(a.launch),
      R(o.coinMint),
      W(creatorAta),
      W(a.saleVault),
      W(a.solVault),
      W(a.poolPayer),
      R(a.poolState),
      R(o.coinTokenProgram),
      R(SYSTEM_PROGRAM),
    ],
    data: concat(CREATE_LAUNCH_DISCRIMINATOR, encodeLaunchParams(o.params)),
  }
}

// ------------------------------------------------------------------ human inputs to exact integers

export interface LaunchInput {
  launchId: bigint
  coinsForSaleWhole: string
  perPhoneCapWhole: string
  /** SOL per whole coin, as typed ("0.0001"). Strings keep it exact. */
  priceSolPerCoin: string
  decimals: number
  windowStartSec: bigint
  windowEndSec: bigint
  minRaiseSol: string
  poolShareBps: number
  tgeUnlockBps: number
  vestingDurationSecs: bigint
  unsoldPolicy: UnsoldPolicyName
}

export type LaunchField =
  'coinsForSale' | 'perPhoneCap' | 'price' | 'decimals' | 'window' | 'minRaise' | 'poolShare' | 'unlock'

export interface Derived {
  params: LaunchParams | null
  errors: Partial<Record<LaunchField, string>>
  /** Preview values, filled whenever their inputs parse (even if another field is wrong). */
  coinsForSale: bigint | null
  poolCoins: bigint | null
  perPhoneCap: bigint | null
  levelStep: bigint | null
  priceNum: bigint | null
  priceDen: bigint | null
  maxRaiseLamports: bigint | null
  maxSharePerPhonePct: number | null
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b))
const pow10 = (n: number) => 10n ** BigInt(n)

/** Exact decimal string to (int, scale): "0.0001" = (1, 4). Null if not a plain non-negative decimal. */
export function parseDecimal(s: string): { int: bigint; scale: number } | null {
  const t = s.trim().replace(/,/g, '')
  if (!/^\d+(\.\d+)?$/.test(t) && !/^\.\d+$/.test(t)) return null
  const [w = '', f = ''] = t.split('.')
  if (f.length > 18) return null
  return { int: BigInt((w || '0') + f), scale: f.length }
}

/** Whole coins (may have up to `decimals` decimals) to base units. */
export function toBaseUnits(s: string, decimals: number): bigint | null {
  const d = parseDecimal(s)
  if (!d || d.scale > decimals) return null
  return d.int * pow10(decimals - d.scale)
}

/** SOL per whole coin to lamports per base unit, as a reduced fraction. */
export function priceFraction(priceSol: string, decimals: number): { num: bigint; den: bigint } | null {
  const d = parseDecimal(priceSol)
  if (!d || d.int === 0n) return null
  const num = d.int * 1_000_000_000n
  const den = pow10(d.scale + decimals)
  const g = gcd(num, den)
  return { num: num / g, den: den / g }
}

/** Every create_launch rule the program enforces, as plain-English field errors. */
export function deriveLaunchParams(i: LaunchInput, nowSec: bigint): Derived {
  const errors: Derived['errors'] = {}
  const out: Derived = {
    params: null,
    errors,
    coinsForSale: null,
    poolCoins: null,
    perPhoneCap: null,
    levelStep: null,
    priceNum: null,
    priceDen: null,
    maxRaiseLamports: null,
    maxSharePerPhonePct: null,
  }
  const decimalsOk = Number.isInteger(i.decimals) && i.decimals >= 0 && i.decimals <= 9
  if (!decimalsOk) errors.decimals = 'Decimals must be 0 to 9'
  const dec = decimalsOk ? i.decimals : 0

  const sale = toBaseUnits(i.coinsForSaleWhole, dec)
  if (sale === null || sale === 0n) errors.coinsForSale = `Enter how many coins are for sale (up to ${dec} decimals)`
  else if (sale > MAX_U64) errors.coinsForSale = 'Too many coins'
  else out.coinsForSale = sale

  const cap = toBaseUnits(i.perPhoneCapWhole, dec)
  if (cap === null || cap === 0n) errors.perPhoneCap = 'Enter the most one phone can buy'
  else if (cap % 10n !== 0n)
    errors.perPhoneCap = 'The per-phone cap must split into 10 equal levels. Try a rounder number'
  else if (out.coinsForSale !== null && cap > out.coinsForSale)
    errors.perPhoneCap = 'One phone cannot buy more than the whole sale'
  else {
    out.perPhoneCap = cap
    out.levelStep = cap / 10n
  }

  const price = decimalsOk ? priceFraction(i.priceSolPerCoin, dec) : null
  if (!price) errors.price = 'Enter a price above 0 SOL'
  else if (price.num > MAX_U64 || price.den > MAX_U64) errors.price = 'This price has too many decimal places'
  else {
    out.priceNum = price.num
    out.priceDen = price.den
    if (out.levelStep !== null && (out.levelStep * price.num) % price.den !== 0n) {
      errors.price =
        'At this price one level does not cost a whole number of lamports. Try a rounder price or per-phone cap'
    }
  }

  if (!Number.isInteger(i.poolShareBps) || i.poolShareBps < 1 || i.poolShareBps > 10_000)
    errors.poolShare = 'Pool share must be 0.01% to 100%'
  if (!Number.isInteger(i.tgeUnlockBps) || i.tgeUnlockBps < 0 || i.tgeUnlockBps > 10_000 || i.vestingDurationSecs < 0n)
    errors.unlock = 'Unlock must be 0% to 100% at open, with a non-negative vesting time'

  if (out.coinsForSale !== null && !errors.poolShare) {
    out.poolCoins = minPoolCoinReserve(out.coinsForSale, i.poolShareBps)
    if (out.coinsForSale + out.poolCoins > MAX_U64) errors.coinsForSale = 'Sale plus pool coins is too large'
  }
  if (out.coinsForSale !== null && out.perPhoneCap !== null)
    out.maxSharePerPhonePct = (Number(out.perPhoneCap) / Number(out.coinsForSale)) * 100
  if (out.coinsForSale !== null && out.priceNum !== null && out.priceDen !== null)
    out.maxRaiseLamports = (out.coinsForSale * out.priceNum) / out.priceDen

  if (i.windowEndSec <= i.windowStartSec) errors.window = 'The window must end after it starts'
  else if (i.windowEndSec <= nowSec) errors.window = 'The window must end in the future'

  const minRaise = parseDecimal(i.minRaiseSol)
  let minRaiseLamports: bigint | null = null
  if (!minRaise || minRaise.scale > 9) errors.minRaise = 'Enter a minimum raise in SOL (up to 9 decimals)'
  else {
    minRaiseLamports = minRaise.int * pow10(9 - minRaise.scale)
    if (out.maxRaiseLamports !== null && minRaiseLamports > out.maxRaiseLamports)
      errors.minRaise = 'Higher than the most this sale can raise. Lower it or raise the price or supply'
  }

  if (
    Object.keys(errors).length === 0 &&
    out.coinsForSale !== null &&
    out.poolCoins !== null &&
    out.perPhoneCap !== null &&
    out.priceNum !== null &&
    out.priceDen !== null &&
    minRaiseLamports !== null
  ) {
    out.params = {
      launchId: i.launchId,
      coinsForSale: out.coinsForSale,
      poolCoins: out.poolCoins,
      priceNum: out.priceNum,
      priceDen: out.priceDen,
      perPhoneCap: out.perPhoneCap,
      windowStart: i.windowStartSec,
      windowEnd: i.windowEndSec,
      minRaiseLamports,
      poolShareBps: i.poolShareBps,
      tgeUnlockBps: i.tgeUnlockBps,
      vestingDurationSecs: i.vestingDurationSecs,
      unsoldPolicy: i.unsoldPolicy,
      poolReserveLamports: POOL_RESERVE_LAMPORTS,
    }
  }
  return out
}

// ------------------------------------------------------------------ mint check (mirror of stirps-core mint.rs)

export type MintError =
  'NotAMint' | 'NotInitialized' | 'HasMintAuthority' | 'HasFreezeAuthority' | 'ExtensionNotAllowed' | 'Malformed'

export interface MintCheck {
  /** The program's verdict: null means create_launch will accept this mint. */
  error: MintError | null
  isMint: boolean
  fixedSupply: boolean | null
  noFreezeAuthority: boolean | null
  safeExtensions: boolean | null
  decimals: number | null
  supply: bigint | null
}

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'

/** Same order of checks and the same verdict as `check_launch_mint`, plus each check on its own for the UI. */
export function checkLaunchMintClient(data: Uint8Array, ownerProgram: string): MintCheck {
  const isT22 = ownerProgram === TOKEN_2022_PROGRAM
  const base: MintCheck = {
    error: 'NotAMint',
    isMint: false,
    fixedSupply: null,
    noFreezeAuthority: null,
    safeExtensions: null,
    decimals: null,
    supply: null,
  }
  if ((ownerProgram !== TOKEN_PROGRAM && !isT22) || data.length < 82) return base
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const zero = (from: number) =>
    data[from] === 0 && data[from + 1] === 0 && data[from + 2] === 0 && data[from + 3] === 0
  const out: MintCheck = {
    error: null,
    isMint: true,
    fixedSupply: zero(0),
    noFreezeAuthority: zero(46),
    safeExtensions: true,
    decimals: data[44] ?? null,
    supply: dv.getBigUint64(36, true),
  }
  // Extensions (looked at independently of the verdict order, for the UI).
  let extError: MintError | null = null
  if (data.length > 82) {
    if (!isT22 || data.length < 166 || data[165] !== 1) extError = 'NotAMint'
    else {
      let at = 166
      while (at + 4 <= data.length) {
        const t = dv.getUint16(at, true)
        const len = dv.getUint16(at + 2, true)
        if (t === 0) break
        if (at + 4 + len > data.length) {
          extError = 'Malformed'
          break
        }
        if (t !== 18 && t !== 19) {
          extError = 'ExtensionNotAllowed'
          break
        }
        at += 4 + len
      }
    }
    out.safeExtensions = extError === null
  }
  // The program's verdict, in its order.
  if (data[45] !== 1) out.error = 'NotInitialized'
  else if (!out.fixedSupply) out.error = 'HasMintAuthority'
  else if (!out.noFreezeAuthority) out.error = 'HasFreezeAuthority'
  else out.error = extError
  if (out.error === 'NotAMint') out.isMint = false
  return out
}

// ------------------------------------------------------------------ Mode B: new fixed-supply Token-2022 coin

/** Seed for CreateAccountWithSeed (max 32 bytes), unique per launch id. */
export const mintSeed = (launchId: bigint) => `stirps-${launchId.toString(36)}`

export async function newCoinMintAddress(creator: string, launchId: bigint): Promise<string> {
  return createAddressWithSeed({
    baseAddress: address(creator),
    programAddress: address(TOKEN_2022_PROGRAM),
    seed: mintSeed(launchId),
  })
}

/** Final mint size once TokenMetadata (name, symbol, empty uri, no extra fields) is added. Rent must cover this. */
export function newMintFinalSpace(name: string, symbol: string): number {
  return MINT_BASE_SPACE + 4 + 32 + 32 + 4 + utf8(name).length + 4 + utf8(symbol).length + 4 + 4
}

export function coinNameErrors(name: string, symbol: string): { name?: string; symbol?: string } {
  const e: { name?: string; symbol?: string } = {}
  const n = utf8(name.trim()).length
  const s = utf8(symbol.trim()).length
  if (n === 0 || n > 32) e.name = 'Name must be 1 to 32 characters'
  if (s === 0 || s > 10) e.symbol = 'Symbol must be 1 to 10 characters'
  else if (!/^[A-Z0-9]+$/.test(symbol.trim())) e.symbol = 'Symbol uses A to Z and 0 to 9 only'
  return e
}

/**
 * The whole Mode B transaction: create the mint (seeded from the wallet),
 * metadata pointer and metadata with no authorities, mint exactly sale +
 * pool coins to the creator, revoke the mint authority, then create_launch.
 */
export async function buildNewTokenLaunchIxs(o: {
  programId: string
  creator: string
  name: string
  symbol: string
  decimals: number
  params: LaunchParams
  /** Rent-exempt minimum for `newMintFinalSpace(name, symbol)` from the RPC. */
  mintRentLamports: bigint
}): Promise<{ mint: string; instructions: Instruction[] }> {
  const name = o.name.trim()
  const symbol = o.symbol.trim()
  const bad = coinNameErrors(name, symbol)
  if (bad.name || bad.symbol) throw new Error(bad.name ?? bad.symbol)
  const T22 = TOKEN_2022_PROGRAM
  const mint = await newCoinMintAddress(o.creator, o.params.launchId)
  const seed = utf8(mintSeed(o.params.launchId))
  const ata = await findAta(o.creator, mint, T22)
  const supply = o.params.coinsForSale + o.params.poolCoins
  const ix = (programId: string, accounts: Instruction['accounts'], data: Uint8Array): Instruction => ({
    programAddress: address(programId),
    accounts,
    data,
  })
  const instructions: Instruction[] = [
    // System CreateAccountWithSeed: base = from = creator (one signer).
    ix(
      SYSTEM_PROGRAM,
      [SW(o.creator), W(mint)],
      concat(
        le(4, 3n),
        key(o.creator),
        le(8, BigInt(seed.length)),
        seed,
        le(8, o.mintRentLamports),
        le(8, BigInt(MINT_BASE_SPACE)),
        key(T22),
      ),
    ),
    // MetadataPointer Initialize: no authority, points at the mint itself.
    ix(T22, [W(mint)], concat([39, 0], new Uint8Array(32), key(mint))),
    // InitializeMint2: mint authority = creator (revoked below), no freeze authority.
    ix(T22, [W(mint)], concat([20, o.decimals], key(o.creator), [0], new Uint8Array(32))),
    // TokenMetadata Initialize, then its update authority to None.
    ix(
      T22,
      [W(mint), R(o.creator), R(mint), S(o.creator)],
      concat(TOKEN_METADATA_DISC.initialize, borshString(name), borshString(symbol), borshString('')),
    ),
    ix(T22, [W(mint), S(o.creator)], concat(TOKEN_METADATA_DISC.updateAuthority, new Uint8Array(32))),
    // Creator's ATA (CreateIdempotent), the full fixed supply, then no mint authority ever again.
    ix(
      ASSOCIATED_TOKEN_PROGRAM,
      [SW(o.creator), W(ata), R(o.creator), R(mint), R(SYSTEM_PROGRAM), R(T22)],
      Uint8Array.from([1]),
    ),
    ix(T22, [W(mint), W(ata), S(o.creator)], concat([7], le(8, supply))),
    ix(T22, [W(mint), S(o.creator)], Uint8Array.from([6, 0, 0])),
    await buildCreateLaunchIx({
      programId: o.programId,
      creator: o.creator,
      coinMint: mint,
      coinTokenProgram: T22,
      params: o.params,
    }),
  ]
  return { mint, instructions }
}

// ------------------------------------------------------------------ RPC reads for the form

async function rpcCall<T>(
  o: { rpcUrl: string; fetchImpl?: typeof fetch },
  method: string,
  params: unknown[],
): Promise<T | null> {
  const res = await (o.fetchImpl ?? fetch)(o.rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) throw new Error(`Solana RPC answered HTTP ${res.status}.`)
  const j = (await res.json()) as { result?: T; error?: unknown }
  return j.error ? null : (j.result ?? null)
}

export interface MintForLaunch {
  check: MintCheck
  tokenProgram: string
  /** Base units in the wallet's associated token account; 0 if it has none. Null without a wallet. */
  walletBalance: bigint | null
}

/** Reads a pasted mint and the wallet's balance of it. Null if no account exists at that address. */
export async function fetchMintForLaunch(
  o: { rpcUrl: string; fetchImpl?: typeof fetch },
  mint: string,
  wallet: string | null,
): Promise<MintForLaunch | null> {
  const acc = await rpcCall<{ value: { data: [string, string]; owner: string } | null }>(o, 'getAccountInfo', [
    mint,
    { encoding: 'base64', commitment: 'confirmed' },
  ])
  if (!acc?.value) return null
  const data = Uint8Array.from(globalThis.atob(acc.value.data[0]), (c) => c.charCodeAt(0))
  const check = checkLaunchMintClient(data, acc.value.owner)
  let walletBalance: bigint | null = null
  if (wallet && check.isMint) {
    const ata = await findAta(wallet, mint, acc.value.owner)
    const bal = await rpcCall<{ value?: { amount?: string } }>(o, 'getTokenAccountBalance', [
      ata,
      { commitment: 'confirmed' },
    ])
    walletBalance = bal?.value?.amount && /^\d+$/.test(bal.value.amount) ? BigInt(bal.value.amount) : 0n
  }
  return { check, tokenProgram: acc.value.owner, walletBalance }
}

export async function fetchRentExempt(o: { rpcUrl: string; fetchImpl?: typeof fetch }, space: number): Promise<bigint> {
  const r = await rpcCall<number>(o, 'getMinimumBalanceForRentExemption', [space, { commitment: 'confirmed' }])
  if (typeof r !== 'number') throw new Error('Could not read rent from the Solana RPC.')
  return BigInt(r)
}

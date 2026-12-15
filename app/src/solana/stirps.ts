// Reader for the on-chain Stirps program. No React Native imports.
//
// Layouts mirror anchor/programs/stirps/src/state.rs field for field. Borsh
// packs fields with no padding, so after `coin_decimals` (1 byte) every u64 in
// `Launch` sits at an unaligned offset: reads go through a DataView cursor.
// Verified byte for byte against fixtures/accounts.json, which the program's
// own test (`layout_fixtures.rs`) writes with Anchor's `try_serialize`.
import {
  address,
  type Address,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Decoder,
  getProgramDerivedAddress,
  isAddress,
} from '@solana/kit'

export const DEFAULT_PROGRAM_ID = 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

/** `sha256("account:<Name>")[..8]`, as Anchor 1.2.2 generates them (checked in tests). */
export const DISCRIMINATOR = {
  Config: Uint8Array.from([155, 12, 170, 224, 30, 250, 204, 130]),
  Launch: Uint8Array.from([144, 51, 51, 163, 206, 85, 213, 38]),
  CommitRecord: Uint8Array.from([80, 209, 175, 51, 87, 253, 14, 115]),
} as const

/** Full account sizes (8 + INIT_SPACE). */
export const ACCOUNT_SIZE = { Config: 73, Launch: 404, CommitRecord: 132 } as const

export const UNSOLD_POLICY = ['ReturnToCreator', 'Burn'] as const
export const LAUNCH_STATE = ['Live', 'Closed', 'PoolOpen', 'Failed'] as const
export const PASS_KIND = ['DirectSgt', 'DevnetSeekerPass', 'DevnetJudgePass'] as const
export type UnsoldPolicy = (typeof UNSOLD_POLICY)[number]
export type LaunchState = (typeof LAUNCH_STATE)[number]
export type PassKind = (typeof PASS_KIND)[number]

export interface Config {
  admin: string
  passSigner: string
  bump: number
}

export interface Launch {
  creator: string
  launchId: bigint
  coinMint: string
  coinTokenProgram: string
  coinDecimals: number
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
  unsoldPolicy: UnsoldPolicy
  poolReserveLamports: bigint
  commitBuckets: number[]
  totalParticipants: number
  totalDepositedLamports: bigint
  oversubscribed: boolean
  boundary: number
  capStar: bigint
  totalAllocatedCoins: bigint
  leftoverCoins: bigint
  totalRaisedLamports: bigint
  poolSolLamports: bigint
  creatorSolLamports: bigint
  poolCoinAmount: bigint
  unsoldCoins: bigint
  state: LaunchState
  creatorSolClaimed: boolean
  creatorReclaimedFailed: boolean
  poolOpenedAt: bigint
  poolState: string
  lpMint: string
  lpBurnAmount: bigint
  bump: number
  saleVaultBump: number
  solVaultBump: number
  poolPayerBump: number
  poolStateBump: number
}

export interface CommitRecord {
  launch: string
  buyer: string
  sgtMint: string
  level: number
  depositLamports: bigint
  passKind: PassKind
  tokensClaimed: bigint
  refundClaimed: boolean
  refundedLamports: bigint
  bump: number
}

export class DecodeError extends Error {}

const addrDecoder = getAddressDecoder()

/** Sequential little-endian reader that never assumes alignment. */
class Cursor {
  private readonly bytes: Uint8Array
  private readonly view: DataView
  private at = 0
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  private need(n: number) {
    if (this.at + n > this.bytes.length) throw new DecodeError(`account data too short at offset ${this.at}`)
  }
  u8(): number {
    this.need(1)
    return this.view.getUint8(this.at++)
  }
  bool(): boolean {
    const v = this.u8()
    if (v > 1) throw new DecodeError(`invalid bool ${v}`)
    return v === 1
  }
  u16(): number {
    this.need(2)
    const v = this.view.getUint16(this.at, true)
    this.at += 2
    return v
  }
  u32(): number {
    this.need(4)
    const v = this.view.getUint32(this.at, true)
    this.at += 4
    return v
  }
  u64(): bigint {
    this.need(8)
    const v = this.view.getBigUint64(this.at, true)
    this.at += 8
    return v
  }
  i64(): bigint {
    this.need(8)
    const v = this.view.getBigInt64(this.at, true)
    this.at += 8
    return v
  }
  pubkey(): string {
    this.need(32)
    const v = addrDecoder.decode(this.bytes.subarray(this.at, this.at + 32))
    this.at += 32
    return v
  }
  enumOf<T extends readonly string[]>(names: T): T[number] {
    const i = this.u8()
    const name = names[i]
    if (name === undefined) throw new DecodeError(`invalid enum variant ${i}`)
    return name
  }
  get offset() {
    return this.at
  }
}

function startAccount(data: Uint8Array, disc: Uint8Array, size: number): Cursor {
  if (data.length < size) throw new DecodeError(`expected ${size} bytes, got ${data.length}`)
  for (let i = 0; i < 8; i++) if (data[i] !== disc[i]) throw new DecodeError('wrong account discriminator')
  const c = new Cursor(data)
  for (let i = 0; i < 8; i++) c.u8()
  return c
}

export function decodeConfig(data: Uint8Array): Config {
  const c = startAccount(data, DISCRIMINATOR.Config, ACCOUNT_SIZE.Config)
  return { admin: c.pubkey(), passSigner: c.pubkey(), bump: c.u8() }
}

export function decodeLaunch(data: Uint8Array): Launch {
  const c = startAccount(data, DISCRIMINATOR.Launch, ACCOUNT_SIZE.Launch)
  const l: Launch = {
    creator: c.pubkey(),
    launchId: c.u64(),
    coinMint: c.pubkey(),
    coinTokenProgram: c.pubkey(),
    coinDecimals: c.u8(),
    coinsForSale: c.u64(),
    poolCoins: c.u64(),
    priceNum: c.u64(),
    priceDen: c.u64(),
    perPhoneCap: c.u64(),
    windowStart: c.i64(),
    windowEnd: c.i64(),
    minRaiseLamports: c.u64(),
    poolShareBps: c.u16(),
    tgeUnlockBps: c.u16(),
    vestingDurationSecs: c.i64(),
    unsoldPolicy: c.enumOf(UNSOLD_POLICY),
    poolReserveLamports: c.u64(),
    commitBuckets: Array.from({ length: 10 }, () => c.u32()),
    totalParticipants: c.u32(),
    totalDepositedLamports: c.u64(),
    oversubscribed: c.bool(),
    boundary: c.u8(),
    capStar: c.u64(),
    totalAllocatedCoins: c.u64(),
    leftoverCoins: c.u64(),
    totalRaisedLamports: c.u64(),
    poolSolLamports: c.u64(),
    creatorSolLamports: c.u64(),
    poolCoinAmount: c.u64(),
    unsoldCoins: c.u64(),
    state: c.enumOf(LAUNCH_STATE),
    creatorSolClaimed: c.bool(),
    creatorReclaimedFailed: c.bool(),
    poolOpenedAt: c.i64(),
    poolState: c.pubkey(),
    lpMint: c.pubkey(),
    lpBurnAmount: c.u64(),
    bump: c.u8(),
    saleVaultBump: c.u8(),
    solVaultBump: c.u8(),
    poolPayerBump: c.u8(),
    poolStateBump: c.u8(),
  }
  if (c.offset !== ACCOUNT_SIZE.Launch)
    throw new DecodeError(`Launch layout ended at ${c.offset}, expected ${ACCOUNT_SIZE.Launch}`)
  return l
}

export function decodeCommitRecord(data: Uint8Array): CommitRecord {
  const c = startAccount(data, DISCRIMINATOR.CommitRecord, ACCOUNT_SIZE.CommitRecord)
  return {
    launch: c.pubkey(),
    buyer: c.pubkey(),
    sgtMint: c.pubkey(),
    level: c.u8(),
    depositLamports: c.u64(),
    passKind: c.enumOf(PASS_KIND),
    tokensClaimed: c.u64(),
    refundClaimed: c.bool(),
    refundedLamports: c.u64(),
    bump: c.u8(),
  }
}

// ------------------------------------------------------------------ PDAs (constants.rs seeds)

const enc = getAddressEncoder()
const u64le = (v: bigint) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, v, true)
  return b
}
const pda = async (programId: string, seeds: (string | Uint8Array)[]) => {
  const [a, bump] = await getProgramDerivedAddress({ programAddress: address(programId), seeds })
  return { address: a as string, bump }
}

export const findConfigPda = (programId = DEFAULT_PROGRAM_ID) => pda(programId, ['config'])
export const findLaunchPda = (creator: string, launchId: bigint, programId = DEFAULT_PROGRAM_ID) =>
  pda(programId, ['launch', enc.encode(address(creator)) as Uint8Array, u64le(launchId)])
export const findSaleVaultPda = (launch: string, programId = DEFAULT_PROGRAM_ID) =>
  pda(programId, ['sale_vault', enc.encode(address(launch)) as Uint8Array])
export const findSolVaultPda = (launch: string, programId = DEFAULT_PROGRAM_ID) =>
  pda(programId, ['sol_vault', enc.encode(address(launch)) as Uint8Array])
export const findPoolPayerPda = (launch: string, programId = DEFAULT_PROGRAM_ID) =>
  pda(programId, ['pool_payer', enc.encode(address(launch)) as Uint8Array])
export const findPoolStatePda = (launch: string, programId = DEFAULT_PROGRAM_ID) =>
  pda(programId, ['pool_state', enc.encode(address(launch)) as Uint8Array])
export const findCommitRecordPda = (launch: string, sgtMint: string, programId = DEFAULT_PROGRAM_ID) =>
  pda(programId, ['commit', enc.encode(address(launch)) as Uint8Array, enc.encode(address(sgtMint)) as Uint8Array])

/** Judge pseudo-mint: `sha256("STIRPS_JUDGE_MINT" ‖ utf8(code))` as an address (server/pass.ts). */
export async function judgePseudoMint(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(`STIRPS_JUDGE_MINT${code}`)
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
  return addrDecoder.decode(digest)
}

export function isValidAddress(a: unknown): a is string {
  return typeof a === 'string' && isAddress(a)
}

// ------------------------------------------------------------------ Token-2022 metadata

export interface MintMeta {
  decimals: number
  name: string | null
  symbol: string | null
  uri: string | null
  tokenProgram: string
}

const EXT_TOKEN_METADATA = 19

/** Reads decimals and, for Token-2022 mints, the on-chain TokenMetadata name/symbol/uri. */
export function decodeMintMeta(data: Uint8Array, ownerProgram: string): MintMeta {
  if (data.length < 82) throw new DecodeError('not a mint')
  const decimals = data[44] ?? 0
  const out: MintMeta = { decimals, name: null, symbol: null, uri: null, tokenProgram: ownerProgram }
  if (ownerProgram !== TOKEN_2022_PROGRAM || data.length < 166 || data[165] !== 1) return out
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let at = 166
  while (at + 4 <= data.length) {
    const type = view.getUint16(at, true)
    const len = view.getUint16(at + 2, true)
    if (type === 0 || at + 4 + len > data.length) break
    if (type === EXT_TOKEN_METADATA) {
      // update_authority (32) ‖ mint (32) ‖ name ‖ symbol ‖ uri ‖ additional_metadata
      let p = at + 4 + 64
      const str = (): string | null => {
        if (p + 4 > at + 4 + len) return null
        const n = view.getUint32(p, true)
        if (p + 4 + n > at + 4 + len) return null
        const s = new TextDecoder().decode(data.subarray(p + 4, p + 4 + n))
        p += 4 + n
        return s.trim() || null
      }
      out.name = str()
      out.symbol = str()
      out.uri = str()
      break
    }
    at += 4 + len
  }
  return out
}

// ------------------------------------------------------------------ JSON-RPC readers

export type RpcFetch = typeof fetch

export interface RpcOptions {
  rpcUrl: string
  programId?: string
  fetchImpl?: RpcFetch
}

type RpcAccount = { data: [string, string]; owner: string; lamports: number } | null

export class RpcError extends Error {}

async function rpc<T>(o: RpcOptions, method: string, params: unknown[]): Promise<T> {
  const f = o.fetchImpl ?? fetch
  let res: Response
  try {
    res = await f(o.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  } catch {
    throw new RpcError('Could not reach the Solana RPC.')
  }
  if (!res.ok) throw new RpcError(`Solana RPC answered HTTP ${res.status}.`)
  const json = (await res.json()) as { result?: T; error?: { message?: string } }
  if (json.error) throw new RpcError(`Solana RPC error: ${json.error.message ?? 'unknown'}`)
  return json.result as T
}

const b64 = (s: string) => Uint8Array.from(globalThis.atob(s), (c) => c.charCodeAt(0))

export interface LaunchAccount {
  address: string
  launch: Launch
}

/** All Launch accounts of the program (dataSize + discriminator filter). Undecodable accounts are skipped. */
export async function fetchLaunches(o: RpcOptions): Promise<LaunchAccount[]> {
  const res = await rpc<{ pubkey: string; account: NonNullable<RpcAccount> }[]>(o, 'getProgramAccounts', [
    o.programId ?? DEFAULT_PROGRAM_ID,
    {
      encoding: 'base64',
      commitment: 'confirmed',
      filters: [
        { dataSize: ACCOUNT_SIZE.Launch },
        { memcmp: { offset: 0, bytes: getBase58Decoder().decode(DISCRIMINATOR.Launch) } },
      ],
    },
  ])
  const out: LaunchAccount[] = []
  for (const r of res ?? []) {
    try {
      out.push({ address: r.pubkey, launch: decodeLaunch(b64(r.account.data[0])) })
    } catch {
      // Not a current-layout Launch; never show half-decoded data.
    }
  }
  return out
}

async function accountInfo(o: RpcOptions, addr: string): Promise<RpcAccount> {
  const res = await rpc<{ value: RpcAccount }>(o, 'getAccountInfo', [
    addr,
    { encoding: 'base64', commitment: 'confirmed' },
  ])
  return res.value
}

export async function fetchLaunch(o: RpcOptions, addr: string): Promise<Launch | null> {
  const a = await accountInfo(o, addr)
  if (!a) return null
  if (a.owner !== (o.programId ?? DEFAULT_PROGRAM_ID)) throw new DecodeError('This address is not a Stirps launch.')
  return decodeLaunch(b64(a.data[0]))
}

export async function fetchCommitRecord(o: RpcOptions, launch: string, sgtMint: string): Promise<CommitRecord | null> {
  const { address: pdaAddr } = await findCommitRecordPda(launch, sgtMint, o.programId ?? DEFAULT_PROGRAM_ID)
  const a = await accountInfo(o, pdaAddr)
  if (!a || a.owner !== (o.programId ?? DEFAULT_PROGRAM_ID)) return null
  return decodeCommitRecord(b64(a.data[0]))
}

/**
 * Checks whether a CommitRecord exists on chain for `(launch, sgtMint)` and
 * fetches the confirming transaction signature for that PDA. Used to recover
 * cleanly when a mobile wallet broadcasts a commit but drops the MWA callback.
 */
export async function fetchLandedCommit(
  o: RpcOptions,
  launch: string,
  sgtMint: string,
): Promise<{ record: CommitRecord; signature: string | null } | null> {
  const programId = o.programId ?? DEFAULT_PROGRAM_ID
  const { address: pdaAddr } = await findCommitRecordPda(launch, sgtMint, programId)
  const a = await accountInfo(o, pdaAddr)
  if (!a || a.owner !== programId) return null
  const record = decodeCommitRecord(b64(a.data[0]))
  const sigs = await rpc<{ signature: string; err: unknown }[]>(o, 'getSignaturesForAddress', [
    pdaAddr,
    { limit: 3, commitment: 'confirmed' },
  ]).catch(() => [])
  const ok = sigs.find((s) => s.err == null)
  return { record, signature: ok?.signature ?? null }
}

export async function fetchMintMeta(o: RpcOptions, mint: string): Promise<MintMeta | null> {
  const a = await accountInfo(o, mint)
  if (!a) return null
  return decodeMintMeta(b64(a.data[0]), a.owner)
}

export type { Address }

/**
 * Which of these launches have a CommitRecord for `sgtMint`: one
 * getMultipleAccounts per 100 launches, reading only the 8-byte discriminator
 * of each record PDA (owner must be the program).
 */
export async function findCommittedLaunches(o: RpcOptions, launches: string[], sgtMint: string): Promise<Set<string>> {
  const programId = o.programId ?? DEFAULT_PROGRAM_ID
  const pdas = await Promise.all(launches.map((l) => findCommitRecordPda(l, sgtMint, programId)))
  const out = new Set<string>()
  for (let i = 0; i < pdas.length; i += 100) {
    const chunk = pdas.slice(i, i + 100)
    const res = await rpc<{ value: ({ data: [string, string]; owner: string } | null)[] }>(o, 'getMultipleAccounts', [
      chunk.map((p) => p.address),
      { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 8 } },
    ])
    res.value.forEach((acc, j) => {
      if (!acc || acc.owner !== programId) return
      const d = b64(acc.data[0])
      if (d.length === 8 && DISCRIMINATOR.CommitRecord.every((b, k) => d[k] === b)) out.add(launches[i + j] as string)
    })
  }
  return out
}

// Seeker Genesis Token checks. Mirrors crates/stirps-core/src/sgt.rs byte for byte.
import { base58Encode, decodePubkey } from './base58.ts';

export const SGT_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const SGT_GROUP_BYTES = decodePubkey(SGT_GROUP);
const BASE_LEN = 165;
const ACCOUNT_TYPE_OFFSET = 165;
const EXTENSIONS_OFFSET = 166;
const ACCOUNT_TYPE_MINT = 1;
const ACCOUNT_TYPE_ACCOUNT = 2;
const MINT_IS_INITIALIZED_OFFSET = 45;
const EXT_UNINITIALIZED = 0;
const EXT_METADATA_POINTER = 18;
const EXT_TOKEN_GROUP_MEMBER = 23;
const METADATA_POINTER_LEN = 64;
const TOKEN_GROUP_MEMBER_LEN = 72;
const ACCOUNT_STATE_OFFSET = 108;
const STATE_INITIALIZED = 1;
const STATE_FROZEN = 2;

export type SgtError =
  | 'NotToken2022'
  | 'NotAMint'
  | 'MintNotInitialized'
  | 'NotInSgtGroup'
  | 'WrongMetadataPointer'
  | 'MemberMintMismatch'
  | 'NotATokenAccount'
  | 'WrongMint'
  | 'WrongOwner'
  | 'NotHeld'
  | 'AccountNotInitialized';

export type SgtResult<T> = { ok: true; value: T } | { ok: false; error: SgtError };

function eq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const u16 = (d: Uint8Array, at: number): number => (d[at] as number) | ((d[at + 1] as number) << 8);
const u64 = (d: Uint8Array, at: number): bigint =>
  new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(at, true);

/** `check_sgt_mint(owner_program, expected_mint, mint_data)`. */
export function checkSgtMint(
  ownerProgram: string,
  expectedMint: Uint8Array,
  data: Uint8Array,
): SgtResult<{ memberNumber: bigint }> {
  if (ownerProgram !== TOKEN_2022_PROGRAM) return { ok: false, error: 'NotToken2022' };
  if (data.length < EXTENSIONS_OFFSET || data[ACCOUNT_TYPE_OFFSET] !== ACCOUNT_TYPE_MINT) return { ok: false, error: 'NotAMint' };
  if (data[MINT_IS_INITIALIZED_OFFSET] !== 1) return { ok: false, error: 'MintNotInitialized' };

  let memberMint: Uint8Array | null = null;
  let group: Uint8Array | null = null;
  let memberNumber: bigint | null = null;
  let metadata: Uint8Array | null = null;
  let at = EXTENSIONS_OFFSET;
  while (at + 4 <= data.length) {
    const type = u16(data, at);
    const len = u16(data, at + 2);
    const start = at + 4;
    const end = start + len;
    if (type === EXT_UNINITIALIZED || end > data.length) break;
    if (type === EXT_METADATA_POINTER && len === METADATA_POINTER_LEN) {
      metadata = data.subarray(start + 32, start + 64);
    } else if (type === EXT_TOKEN_GROUP_MEMBER && len === TOKEN_GROUP_MEMBER_LEN) {
      memberMint = data.subarray(start, start + 32);
      group = data.subarray(start + 32, start + 64);
      memberNumber = u64(data, start + 64);
    }
    at = end;
  }
  if (!memberMint || !group || memberNumber === null || !eq(group, SGT_GROUP_BYTES)) return { ok: false, error: 'NotInSgtGroup' };
  if (!eq(memberMint, expectedMint)) return { ok: false, error: 'MemberMintMismatch' };
  if (!metadata || !eq(metadata, SGT_GROUP_BYTES)) return { ok: false, error: 'WrongMetadataPointer' };
  return { ok: true, value: { memberNumber } };
}

/** `check_sgt_token_account(owner_program, data, expected_mint, expected_owner)`. Accepts frozen. */
export function checkSgtTokenAccount(
  ownerProgram: string,
  data: Uint8Array,
  expectedMint: Uint8Array,
  expectedOwner: Uint8Array,
): SgtResult<null> {
  if (ownerProgram !== TOKEN_2022_PROGRAM) return { ok: false, error: 'NotToken2022' };
  if (data.length < BASE_LEN) return { ok: false, error: 'NotATokenAccount' };
  if (data.length > BASE_LEN && data[ACCOUNT_TYPE_OFFSET] !== ACCOUNT_TYPE_ACCOUNT) return { ok: false, error: 'NotATokenAccount' };
  const state = data[ACCOUNT_STATE_OFFSET];
  if (state !== STATE_INITIALIZED && state !== STATE_FROZEN) return { ok: false, error: 'AccountNotInitialized' };
  if (!eq(data.subarray(0, 32), expectedMint)) return { ok: false, error: 'WrongMint' };
  if (!eq(data.subarray(32, 64), expectedOwner)) return { ok: false, error: 'WrongOwner' };
  if (u64(data, 64) !== 1n) return { ok: false, error: 'NotHeld' };
  return { ok: true, value: null };
}

// ------------------------------------------------------------------ RPC lookup

export type RpcCall = (method: string, params: unknown[]) => Promise<unknown>;

/** Minimal JSON-RPC client. The RPC URL may contain an API key, so errors never include it. */
export function makeRpc(url: string, fetchImpl: typeof fetch = fetch): RpcCall {
  let id = 0;
  return async (method, params) => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    if (!res.ok) throw new Error(`Solana RPC ${method} failed with HTTP ${res.status}`);
    const json = (await res.json()) as { result?: unknown; error?: { code?: number } };
    if (json.error) throw new Error(`Solana RPC ${method} error ${json.error.code ?? ''}`.trim());
    return json.result;
  };
}

export interface FoundSgt {
  mint: string;
  tokenAccount: string;
  memberNumber: number;
}

type RpcAccount = { owner: string; data: [string, string] } | null;

/**
 * Lists the wallet's Seeker Genesis Tokens on mainnet, verified with the same
 * byte checks as the program, sorted by member number.
 */
export async function findSeekerGenesisTokens(rpc: RpcCall, wallet: string): Promise<FoundSgt[]> {
  const owner = decodePubkey(wallet);
  const res = (await rpc('getTokenAccountsByOwner', [
    wallet,
    { programId: TOKEN_2022_PROGRAM },
    { encoding: 'base64', commitment: 'confirmed' },
  ])) as { value: Array<{ pubkey: string; account: NonNullable<RpcAccount> }> };

  const held = new Map<string, string>(); // mint -> token account
  for (const { pubkey, account } of res.value) {
    const data = Buffer.from(account.data[0], 'base64');
    if (data.length < 64) continue;
    const mint = data.subarray(0, 32);
    if (checkSgtTokenAccount(account.owner, data, mint, owner).ok) held.set(base58Encode(mint), pubkey);
  }
  if (held.size === 0) return [];

  const mints = [...held.keys()];
  const found: FoundSgt[] = [];
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    const accts = (await rpc('getMultipleAccounts', [batch, { encoding: 'base64', commitment: 'confirmed' }])) as {
      value: RpcAccount[];
    };
    batch.forEach((mint, j) => {
      const a = accts.value[j];
      if (!a) return;
      const r = checkSgtMint(a.owner, decodePubkey(mint), Buffer.from(a.data[0], 'base64'));
      if (r.ok) found.push({ mint, tokenAccount: held.get(mint) as string, memberNumber: Number(r.value.memberNumber) });
    });
  }
  return found.sort((a, b) => a.memberNumber - b.memberNumber);
}

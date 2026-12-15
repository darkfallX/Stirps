// A wallet's Seeker ID (.skr name) from AllDomains on mainnet, with no SDK.
//
// Facts read from the official @onsol/tldparser 1.2.1 (onsol-labs/tld-parser):
//   TLD House program   TLDHkysf5pCnKsVA4gXpNvmy7psXLPEu4LAdDJthT9S
//   MainDomain PDA      ["main_domain", wallet] under TLD House
//   MainDomain account  disc[109,239,227,199,98,226,66,175] | nameAccount(32) | tld(string) | domain(string)
//   Name record header  disc(8) | parentName(32) | owner(32) | nclass(32) | expiresAt u64 LE secs (104..112) | ...
// Like the library's getMainDomainChecked, a name counts only if the name
// record is still owned by this wallet and not expired: a MainDomain left
// behind after the name was sold or lapsed is never shown. Names wrapped as an
// NFT need three more calls to prove ownership; they return null (unverified)
// rather than an unchecked name. Two getAccountInfo calls, no getProgramAccounts.
import { createHash } from 'node:crypto';
import { base58Encode, decodePubkey } from './base58.ts';
import type { RpcCall } from './sgt.ts';

export const TLD_HOUSE_PROGRAM = 'TLDHkysf5pCnKsVA4gXpNvmy7psXLPEu4LAdDJthT9S';
export const ANS_PROGRAM = 'ALTNSZ46uaAUU7XUV6awvdorLGqAsPwa9shm7h4uP2FK';
export const MAIN_DOMAIN_DISCRIMINATOR = [109, 239, 227, 199, 98, 226, 66, 175];

// ------------------------------------------------------------------ PDA (ed25519 on-curve check, no deps)
const P = 2n ** 255n - 19n;
const modp = (a: bigint) => ((a % P) + P) % P;
function powmod(b: bigint, e: bigint): bigint {
  let r = 1n;
  b = modp(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
const D = modp(-121665n * powmod(121666n, P - 2n));

/** Same acceptance as curve25519-dalek's CompressedEdwardsY::decompress (a PDA must be off-curve). */
export function isOnCurve(bytes: Uint8Array): boolean {
  const b = Uint8Array.from(bytes);
  b[31] = (b[31] as number) & 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i] as number);
  y = modp(y);
  const u = modp(y * y - 1n);
  const v = modp(D * y * y + 1n);
  const v3 = (v * v * v) % P;
  const x = (((u * v3) % P) * powmod((((((u * v3) % P) * v3) % P) * v) % P, (P - 5n) / 8n)) % P;
  const vx2 = (((v * x) % P) * x) % P;
  return vx2 === u || vx2 === modp(-u);
}

export function findPda(seeds: Uint8Array[], programId: string): string {
  const pid = decodePubkey(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256');
    for (const s of seeds) h.update(s);
    h.update(Uint8Array.from([bump]));
    h.update(pid);
    h.update(Buffer.from('ProgramDerivedAddress'));
    const d = new Uint8Array(h.digest());
    if (!isOnCurve(d)) return base58Encode(d);
  }
  throw new Error('no PDA');
}

export const mainDomainAddress = (wallet: string) => findPda([Buffer.from('main_domain'), decodePubkey(wallet)], TLD_HOUSE_PROGRAM);

// ------------------------------------------------------------------ decoding

export interface MainDomain {
  nameAccount: string;
  tld: string;
  domain: string;
}

export function decodeMainDomain(data: Uint8Array): MainDomain | null {
  if (data.length < 48) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== MAIN_DOMAIN_DISCRIMINATOR[i]) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const nameAccount = base58Encode(data.subarray(8, 40));
  let at = 40;
  const str = (): string | null => {
    if (at + 4 > data.length) return null;
    const n = dv.getUint32(at, true);
    if (n > 256 || at + 4 + n > data.length) return null;
    const s = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(at + 4, at + 4 + n));
    at += 4 + n;
    return s;
  };
  try {
    const tld = str();
    const domain = str();
    if (tld === null || domain === null || domain.length === 0) return null;
    return { nameAccount, tld, domain };
  } catch {
    return null;
  }
}

export interface NameRecordHeader {
  owner: string;
  expiresAtSec: bigint;
}

export function decodeNameRecordHeader(data: Uint8Array): NameRecordHeader | null {
  if (data.length < 112) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { owner: base58Encode(data.subarray(40, 72)), expiresAtSec: dv.getBigUint64(104, true) };
}

type RpcAccount = { value: { data: [string, string]; owner: string } | null } | null;
const accountData = (r: unknown, owner: string): Uint8Array | null => {
  const v = (r as RpcAccount)?.value;
  if (!v || v.owner !== owner) return null;
  return Uint8Array.from(Buffer.from(v.data[0], 'base64'));
};

/**
 * The wallet's verified `.skr` main domain ("alice.skr"), or null when it has
 * none, it is another TLD, the name moved, expired, is NFT-wrapped, or the
 * RPC failed. Never throws: a Seeker ID must not block the SGT check.
 */
export async function findSkrName(rpc: RpcCall, wallet: string, nowSec: number = Math.floor(Date.now() / 1000)): Promise<string | null> {
  try {
    const md = decodeMainDomain(
      accountData(await rpc('getAccountInfo', [mainDomainAddress(wallet), { encoding: 'base64', commitment: 'confirmed' }]), TLD_HOUSE_PROGRAM) ?? new Uint8Array(),
    );
    if (!md || md.tld.toLowerCase() !== '.skr') return null;
    const header = decodeNameRecordHeader(
      accountData(await rpc('getAccountInfo', [md.nameAccount, { encoding: 'base64', commitment: 'confirmed' }]), ANS_PROGRAM) ?? new Uint8Array(),
    );
    if (!header || header.owner !== wallet) return null;
    if (header.expiresAtSec !== 0n && header.expiresAtSec < BigInt(nowSec)) return null;
    return `${md.domain}${md.tld}`.toLowerCase();
  } catch {
    return null;
  }
}

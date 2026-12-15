// Sign-in with Solana challenges and the devnet pass signer.
// The pass bytes mirror crates/stirps-core/src/pass.rs::pass_message exactly.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { base58Encode, decodePubkey } from './base58.ts';
import { hitRateLimit } from './db.ts';
import type { Db } from './db.ts';
import type { Cluster } from './env.ts';

export const SEEKER_PASS_TAG = 'STIRPS_PASS_V1';
export const JUDGE_PASS_TAG = 'STIRPS_JUDGE_V1';
export const JUDGE_MINT_PREFIX = 'STIRPS_JUDGE_MINT';
export const CLUSTER_TAG: Record<Cluster, number | null> = { localnet: 0, devnet: 1, mainnet: null };
export const PASS_TTL_SECS = 300;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const JUDGE_BANNER = 'Judge pass · devnet · not a Seeker';

export type PassKind = 'seeker' | 'judge';

export interface PassFields {
  kind: PassKind;
  programId: Uint8Array;
  cluster: number;
  launch: Uint8Array;
  buyer: Uint8Array;
  mint: Uint8Array;
  expiry: bigint;
}

/** `tag ‖ program_id ‖ cluster ‖ launch ‖ buyer ‖ mint ‖ expiry_i64_le` */
export function passMessage(f: PassFields): Uint8Array {
  const tag = Buffer.from(f.kind === 'seeker' ? SEEKER_PASS_TAG : JUDGE_PASS_TAG, 'ascii');
  for (const [name, v] of [
    ['programId', f.programId],
    ['launch', f.launch],
    ['buyer', f.buyer],
    ['mint', f.mint],
  ] as const) {
    if (v.length !== 32) throw new Error(`${name} must be 32 bytes`);
  }
  if (!Number.isInteger(f.cluster) || f.cluster < 0 || f.cluster > 255) throw new Error('cluster must be a byte');
  const expiry = Buffer.alloc(8);
  expiry.writeBigInt64LE(f.expiry);
  return Uint8Array.from(
    Buffer.concat([tag, f.programId, Buffer.from([f.cluster]), f.launch, f.buyer, f.mint, expiry]),
  );
}

/** Judge pseudo-mint: `sha256("STIRPS_JUDGE_MINT" ‖ utf8(code))`. One code = one "phone". */
export function judgePseudoMint(code: string): Uint8Array {
  return Uint8Array.from(createHash('sha256').update(JUDGE_MINT_PREFIX, 'ascii').update(code, 'utf8').digest());
}

export function hashJudgeCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

// ------------------------------------------------------------------ Ed25519 keys

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyFromRaw(raw: Uint8Array): KeyObject {
  return createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw]), format: 'der', type: 'spki' });
}

export function rawPublicKey(key: KeyObject): Uint8Array {
  const der = key.export({ format: 'der', type: 'spki' });
  return Uint8Array.from(der.subarray(der.length - 32));
}

export interface PassSigner {
  publicKey: string;
  ephemeral: boolean;
  sign(message: Uint8Array): Uint8Array;
}

/** The private key stays inside this closure; only the public key is exposed. */
export function makePassSigner(seed: Uint8Array | null): PassSigner {
  let privateKey: KeyObject;
  if (seed) {
    privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  } else {
    privateKey = generateKeyPairSync('ed25519').privateKey;
  }
  const publicKey = base58Encode(rawPublicKey(createPublicKey(privateKey)));
  return {
    publicKey,
    ephemeral: seed === null,
    sign: (message) => Uint8Array.from(sign(null, message, privateKey)),
  };
}

/** Verifies a wallet's Ed25519 signature over `message`. Never throws. */
export function verifyWalletSignature(wallet: string, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    if (signature.length !== 64) return false;
    return verify(null, message, publicKeyFromRaw(decodePubkey(wallet)), signature);
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ SIWS challenges

export function siwsMessage(p: { domain: string; wallet: string; nonce: string; issuedAt: Date; expiresAt: Date; cluster: Cluster }): string {
  return [
    `${p.domain} wants you to sign in with your Solana account:`,
    p.wallet,
    '',
    'Sign in to Stirps to prove you own this wallet. This does not move any funds.',
    '',
    `URI: https://${p.domain}`,
    'Version: 1',
    `Chain ID: ${p.cluster}`,
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt.toISOString()}`,
    `Expiration Time: ${p.expiresAt.toISOString()}`,
  ].join('\n');
}

export function createChallenge(
  db: Db,
  wallet: string,
  now: number,
  cluster: Cluster,
  domain = 'github.com/darkfallX/Stirps',
) {
  decodePubkey(wallet);
  const nonce = randomBytes(32).toString('hex');
  const expiresAt = now + CHALLENGE_TTL_MS;
  const message = siwsMessage({ domain, wallet, nonce, issuedAt: new Date(now), expiresAt: new Date(expiresAt), cluster });
  db.prepare('DELETE FROM auth_challenges WHERE expires_at < ?').run(now - CHALLENGE_TTL_MS);
  db.prepare('INSERT INTO auth_challenges (nonce, wallet, message, expires_at, used) VALUES (?, ?, ?, ?, 0)').run(
    nonce,
    wallet,
    message,
    expiresAt,
  );
  return { nonce, message, expiresAt };
}

export type ChallengeError = 'UNKNOWN_NONCE' | 'NONCE_WALLET_MISMATCH' | 'NONCE_EXPIRED' | 'NONCE_USED' | 'BAD_SIGNATURE';

/**
 * Verifies the wallet signed the stored challenge, then consumes the nonce
 * atomically (single use). The signature is checked first, so a wrong
 * signature never burns the nonce.
 */
export function consumeChallenge(
  db: Db,
  p: { wallet: string; nonce: string; signature: Uint8Array },
  now: number,
): { ok: true } | { ok: false; error: ChallengeError } {
  const row = db.prepare('SELECT wallet, message, expires_at, used FROM auth_challenges WHERE nonce = ?').get(p.nonce) as
    | { wallet: string; message: string; expires_at: number; used: number }
    | undefined;
  if (!row) return { ok: false, error: 'UNKNOWN_NONCE' };
  if (row.wallet !== p.wallet) return { ok: false, error: 'NONCE_WALLET_MISMATCH' };
  if (row.used) return { ok: false, error: 'NONCE_USED' };
  if (row.expires_at <= now) return { ok: false, error: 'NONCE_EXPIRED' };
  if (!verifyWalletSignature(p.wallet, Buffer.from(row.message, 'utf8'), p.signature)) return { ok: false, error: 'BAD_SIGNATURE' };
  const res = db
    .prepare('UPDATE auth_challenges SET used = 1 WHERE nonce = ? AND used = 0 AND expires_at > ?')
    .run(p.nonce, now);
  if (Number(res.changes) !== 1) return { ok: false, error: 'NONCE_USED' };
  return { ok: true };
}

// ------------------------------------------------------------------ judge codes

export function addJudgeCode(db: Db, code: string, label: string, now: number, maxUses = 50): void {
  if (code.length < 8) throw new Error('judge code must be at least 8 characters');
  db.prepare(
    `INSERT INTO judge_codes (code_hash, label, issued_at, max_uses, uses, revoked) VALUES (?, ?, ?, ?, 0, 0)
     ON CONFLICT(code_hash) DO NOTHING`,
  ).run(hashJudgeCode(code), label, now, maxUses);
}

export function newJudgeCode(): string {
  return `judge-${randomBytes(9).toString('base64url')}`;
}

export type JudgeCodeError = 'JUDGE_CODE_INVALID' | 'JUDGE_CODE_EXHAUSTED' | 'RATE_LIMITED';

/** Validates and counts one use of a judge code, with per-IP and per-code limits. */
export function useJudgeCode(db: Db, code: string, ip: string, now: number): { ok: true; label: string } | { ok: false; error: JudgeCodeError } {
  if (!hitRateLimit(db, `judge-ip:${ip}`, 10, 10 * 60 * 1000, now)) return { ok: false, error: 'RATE_LIMITED' };
  const hash = hashJudgeCode(code);
  if (!hitRateLimit(db, `judge-code:${hash}`, 20, 10 * 60 * 1000, now)) return { ok: false, error: 'RATE_LIMITED' };
  const row = db
    .prepare('UPDATE judge_codes SET uses = uses + 1 WHERE code_hash = ? AND revoked = 0 AND uses < max_uses RETURNING label')
    .get(hash) as { label: string } | undefined;
  if (row) return { ok: true, label: row.label };
  const exists = db.prepare('SELECT 1 FROM judge_codes WHERE code_hash = ? AND revoked = 0').get(hash);
  return { ok: false, error: exists ? 'JUDGE_CODE_EXHAUSTED' : 'JUDGE_CODE_INVALID' };
}

// ------------------------------------------------------------------ issue a pass

export interface IssuedPass {
  kind: PassKind;
  programId: string;
  cluster: number;
  launch: string;
  buyer: string;
  mint: string;
  expiry: number;
  messageBase64: string;
  signatureBase64: string;
  signerPubkey: string;
}

export function issuePass(
  signer: PassSigner,
  p: { kind: PassKind; programId: string; cluster: number; launch: string; buyer: string; mint: Uint8Array; nowSecs: number },
): IssuedPass {
  const expiry = p.nowSecs + PASS_TTL_SECS;
  const message = passMessage({
    kind: p.kind,
    programId: decodePubkey(p.programId),
    cluster: p.cluster,
    launch: decodePubkey(p.launch),
    buyer: decodePubkey(p.buyer),
    mint: p.mint,
    expiry: BigInt(expiry),
  });
  const signature = signer.sign(message);
  return {
    kind: p.kind,
    programId: p.programId,
    cluster: p.cluster,
    launch: p.launch,
    buyer: p.buyer,
    mint: base58Encode(p.mint),
    expiry,
    messageBase64: Buffer.from(message).toString('base64'),
    signatureBase64: Buffer.from(signature).toString('base64'),
    signerPubkey: signer.publicKey,
  };
}

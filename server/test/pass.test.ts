// Pass bytes, signatures, SIWS single-use challenges, judge codes.
import assert from 'node:assert/strict';
import { createHash, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { base58Encode, decodePubkey } from '../src/base58.ts';
import {
  JUDGE_MINT_PREFIX,
  JUDGE_PASS_TAG,
  SEEKER_PASS_TAG,
  addJudgeCode,
  consumeChallenge,
  createChallenge,
  issuePass,
  judgePseudoMint,
  makePassSigner,
  passMessage,
  publicKeyFromRaw,
  useJudgeCode,
  verifyWalletSignature,
} from '../src/pass.ts';
import { REPO, clock, memDb, testWallet } from './helpers.ts';

const RUST = readFileSync(resolve(REPO, 'crates', 'stirps-core', 'src', 'pass.rs'), 'utf8');
const rustConst = (name: string) => {
  const m = new RegExp(`pub const ${name}: &\\[u8; \\d+\\] = b"([^"]+)";`).exec(RUST);
  assert.ok(m, `const ${name} in pass.rs`);
  return m[1];
};

test('tags and judge prefix are byte-identical to stirps-core (read from the Rust source)', () => {
  assert.equal(SEEKER_PASS_TAG, rustConst('SEEKER_PASS_TAG'));
  assert.equal(JUDGE_PASS_TAG, rustConst('JUDGE_PASS_TAG'));
  assert.equal(JUDGE_MINT_PREFIX, rustConst('JUDGE_MINT_PREFIX'));
});

test('pass messages equal the Rust cross-language vectors, byte for byte', () => {
  const vectors = [...RUST.matchAll(/"(5354495250535f[0-9a-f]+)"/g)].map((m) => m[1]);
  assert.equal(vectors.length, 2);
  const base = {
    programId: decodePubkey('muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy'),
    cluster: 1,
    launch: decodePubkey('4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'),
    buyer: decodePubkey('D2ehKLUQApN8ZxcANjwuTJC7bk7BMJn2voofXy17tCrs'),
    expiry: 1_797_200_000n,
  };
  const seeker = passMessage({ ...base, kind: 'seeker', mint: decodePubkey('5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj') });
  const judge = passMessage({ ...base, kind: 'judge', mint: judgePseudoMint('judge-demo-code-1') });
  assert.equal(Buffer.from(seeker).toString('hex'), vectors[0]);
  assert.equal(Buffer.from(judge).toString('hex'), vectors[1]);
});

test('message layout offsets match stirps-core', () => {
  const f = { programId: new Uint8Array(32).fill(1), cluster: 1, launch: new Uint8Array(32).fill(2), buyer: new Uint8Array(32).fill(3), mint: new Uint8Array(32).fill(4), expiry: 1_800_000_000n };
  const m = Buffer.from(passMessage({ ...f, kind: 'seeker' }));
  assert.equal(m.length, 14 + 32 + 1 + 96 + 8);
  assert.equal(m.subarray(0, 14).toString('ascii'), 'STIRPS_PASS_V1');
  assert.ok(m.subarray(14, 46).every((b) => b === 1));
  assert.equal(m[46], 1);
  assert.ok(m.subarray(47, 79).every((b) => b === 2));
  assert.ok(m.subarray(79, 111).every((b) => b === 3));
  assert.ok(m.subarray(111, 143).every((b) => b === 4));
  assert.equal(m.readBigInt64LE(143), 1_800_000_000n);
  assert.equal(passMessage({ ...f, kind: 'judge' }).length, 152);
  assert.throws(() => passMessage({ ...f, kind: 'seeker', mint: new Uint8Array(31) }));
});

test('judge pseudo-mint is sha256(STIRPS_JUDGE_MINT || code), deterministic and code-specific', () => {
  const expected = createHash('sha256').update('STIRPS_JUDGE_MINTjudge-demo-code-1').digest();
  assert.deepEqual(Buffer.from(judgePseudoMint('judge-demo-code-1')), expected);
  assert.deepEqual(judgePseudoMint('judge-demo-code-1'), judgePseudoMint('judge-demo-code-1'));
  assert.notDeepEqual(judgePseudoMint('judge-demo-code-1'), judgePseudoMint('judge-demo-code-2'));
});

test('issued passes verify with the signer key, and the key comes from the seed only', () => {
  const signer = makePassSigner(new Uint8Array(32).fill(9));
  assert.equal(signer.ephemeral, false);
  assert.equal(makePassSigner(new Uint8Array(32).fill(9)).publicKey, signer.publicKey);
  const w = testWallet();
  const pass = issuePass(signer, {
    kind: 'seeker',
    programId: 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy',
    cluster: 1,
    launch: '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T',
    buyer: w.address,
    mint: decodePubkey('5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj'),
    nowSecs: 1_797_000_000,
  });
  assert.equal(pass.expiry, 1_797_000_300);
  const msg = Buffer.from(pass.messageBase64, 'base64');
  assert.ok(verify(null, msg, publicKeyFromRaw(decodePubkey(signer.publicKey)), Buffer.from(pass.signatureBase64, 'base64')));
  assert.equal(Buffer.from(msg.subarray(79, 111)).toString('hex'), Buffer.from(w.raw).toString('hex'));
  // Never exposes private material.
  assert.deepEqual(Object.keys(signer).sort(), ['ephemeral', 'publicKey', 'sign']);
  const eph = makePassSigner(null);
  assert.equal(eph.ephemeral, true);
  assert.notEqual(eph.publicKey, makePassSigner(null).publicKey);
});

test('wallet signatures: right wallet passes, wrong wallet or message fails', () => {
  const w = testWallet();
  const other = testWallet();
  const sig = w.sign('hello');
  assert.equal(verifyWalletSignature(w.address, Buffer.from('hello'), sig), true);
  assert.equal(verifyWalletSignature(other.address, Buffer.from('hello'), sig), false);
  assert.equal(verifyWalletSignature(w.address, Buffer.from('hellO'), sig), false);
  assert.equal(verifyWalletSignature(w.address, Buffer.from('hello'), sig.subarray(0, 63)), false);
  assert.equal(verifyWalletSignature('not-a-wallet', Buffer.from('hello'), sig), false);
});

test('SIWS challenge is single-use, wallet-bound and expires; a bad signature does not burn it', () => {
  const db = memDb();
  const c = clock();
  const w = testWallet();
  const ch = createChallenge(db, w.address, c.now(), 'devnet');
  assert.match(ch.nonce, /^[0-9a-f]{64}$/);
  assert.ok(ch.message.includes(w.address) && ch.message.includes(ch.nonce));
  assert.equal(ch.expiresAt, c.now() + 5 * 60_000);

  const bad = testWallet().sign(ch.message);
  assert.deepEqual(consumeChallenge(db, { wallet: w.address, nonce: ch.nonce, signature: bad }, c.now()), { ok: false, error: 'BAD_SIGNATURE' });
  const good = w.sign(ch.message);
  assert.deepEqual(consumeChallenge(db, { wallet: testWallet().address, nonce: ch.nonce, signature: good }, c.now()), { ok: false, error: 'NONCE_WALLET_MISMATCH' });
  assert.deepEqual(consumeChallenge(db, { wallet: w.address, nonce: ch.nonce, signature: good }, c.now()), { ok: true });
  assert.deepEqual(consumeChallenge(db, { wallet: w.address, nonce: ch.nonce, signature: good }, c.now()), { ok: false, error: 'NONCE_USED' });
  assert.deepEqual(consumeChallenge(db, { wallet: w.address, nonce: 'f'.repeat(64), signature: good }, c.now()), { ok: false, error: 'UNKNOWN_NONCE' });

  const ch2 = createChallenge(db, w.address, c.now(), 'devnet');
  c.advance(5 * 60_000);
  assert.deepEqual(consumeChallenge(db, { wallet: w.address, nonce: ch2.nonce, signature: w.sign(ch2.message) }, c.now()), { ok: false, error: 'NONCE_EXPIRED' });
});

test('judge codes: stored hashed, valid code counts uses, unknown/exhausted refused, per-IP rate limit', () => {
  const db = memDb();
  const c = clock();
  addJudgeCode(db, 'judge-demo-code-1', 'demo', c.now(), 2);
  const stored = db.prepare('SELECT code_hash FROM judge_codes').all() as Array<{ code_hash: string }>;
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0]?.code_hash, 'judge-demo-code-1');
  assert.equal(stored[0]?.code_hash.length, 64);

  assert.deepEqual(useJudgeCode(db, 'judge-demo-code-1', '1.1.1.1', c.now()), { ok: true, label: 'demo' });
  assert.deepEqual(useJudgeCode(db, 'judge-demo-code-1', '1.1.1.1', c.now()), { ok: true, label: 'demo' });
  assert.deepEqual(useJudgeCode(db, 'judge-demo-code-1', '1.1.1.1', c.now()), { ok: false, error: 'JUDGE_CODE_EXHAUSTED' });
  assert.deepEqual(useJudgeCode(db, 'judge-wrong-code', '2.2.2.2', c.now()), { ok: false, error: 'JUDGE_CODE_INVALID' });

  // 10 attempts per IP per 10 minutes; the 11th is limited, and the window resets.
  for (let i = 0; i < 9; i++) useJudgeCode(db, 'judge-wrong-code', '3.3.3.3', c.now());
  assert.deepEqual(useJudgeCode(db, 'judge-wrong-code', '3.3.3.3', c.now()), { ok: false, error: 'JUDGE_CODE_INVALID' });
  assert.deepEqual(useJudgeCode(db, 'judge-wrong-code', '3.3.3.3', c.now()), { ok: false, error: 'RATE_LIMITED' });
  c.advance(10 * 60_000);
  assert.deepEqual(useJudgeCode(db, 'judge-wrong-code', '3.3.3.3', c.now()), { ok: false, error: 'JUDGE_CODE_INVALID' });
  assert.throws(() => addJudgeCode(db, 'short', 'x', c.now()));
});

test('base58 encoding of the signer key is a valid pubkey', () => {
  const s = makePassSigner(new Uint8Array(32).fill(3));
  assert.equal(base58Encode(decodePubkey(s.publicKey)), s.publicKey);
});

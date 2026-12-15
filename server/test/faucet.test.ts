// The faucet's hand-built transfer: exact bytes and a valid Ed25519 signature.
import assert from 'node:assert/strict';
import { verify } from 'node:crypto';
import { test } from 'node:test';
import { base58Decode, base58Encode, decodePubkey } from '../src/base58.ts';
import { buildTransfer, FAUCET_LAMPORTS, makeFaucet, sendDrip, transferMessage } from '../src/faucet.ts';
import { publicKeyFromRaw } from '../src/pass.ts';

const SEED = new Uint8Array(32).fill(7);
const TO = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';

test('no seed, no faucet', () => {
  assert.equal(makeFaucet(null), null);
});

test('transfer message: legacy layout, System Program Transfer of exactly 0.15 SOL', () => {
  const f = makeFaucet(SEED)!;
  const m = transferMessage(f.publicKey, TO, FAUCET_LAMPORTS, BLOCKHASH);
  assert.equal(m.length, 150);
  assert.deepEqual([...m.subarray(0, 4)], [1, 0, 1, 3], 'header [1 signer, 0 ro-signed, 1 ro-unsigned], 3 keys');
  assert.deepEqual([...m.subarray(4, 36)], [...decodePubkey(f.publicKey)], 'fee payer and sender');
  assert.deepEqual([...m.subarray(36, 68)], [...decodePubkey(TO)], 'recipient');
  assert.deepEqual([...m.subarray(68, 100)], new Array(32).fill(0), 'System Program 111..1');
  assert.deepEqual([...m.subarray(100, 132)], [...base58Decode(BLOCKHASH)], 'recent blockhash');
  assert.deepEqual([...m.subarray(132, 138)], [1, 2, 2, 0, 1, 12], '1 ix, program index 2, accounts [0,1], 12 data bytes');
  const dv = new DataView(m.buffer, m.byteOffset);
  assert.equal(dv.getUint32(138, true), 2, 'SystemInstruction::Transfer');
  assert.equal(dv.getBigUint64(142, true), 150_000_000n);
});

test('signed transaction is 215 bytes, the Ed25519 signature verifies, and is the tx id', () => {
  const f = makeFaucet(SEED)!;
  const { wire, signature } = buildTransfer(f, TO, FAUCET_LAMPORTS, BLOCKHASH);
  assert.equal(wire.length, 215);
  assert.equal(wire[0], 1, 'one signature');
  const sig = wire.subarray(1, 65);
  const message = wire.subarray(65);
  assert.ok(verify(null, message, publicKeyFromRaw(decodePubkey(f.publicKey)), sig));
  assert.equal(signature, base58Encode(sig));
  const tampered = Uint8Array.from(message);
  tampered[149] = (tampered[149] as number) ^ 1;
  assert.equal(verify(null, tampered, publicKeyFromRaw(decodePubkey(f.publicKey)), sig), false);
});

test('sendDrip: fetches a blockhash, sends base64 with preflight on, returns the signature', async () => {
  const f = makeFaucet(SEED)!;
  const calls: { method: string; params: unknown[] }[] = [];
  const rpc = async (method: string, params: unknown[]) => {
    calls.push({ method, params });
    if (method === 'getLatestBlockhash') return { value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1 } };
    const wire = Buffer.from(params[0] as string, 'base64');
    return base58Encode(wire.subarray(1, 65));
  };
  const sig = await sendDrip(rpc, f, TO);
  assert.deepEqual(
    calls.map((c) => c.method),
    ['getLatestBlockhash', 'sendTransaction'],
  );
  assert.deepEqual(calls[1]?.params[1], { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed' });
  assert.equal(sig, buildTransfer(f, TO, FAUCET_LAMPORTS, BLOCKHASH).signature);
});

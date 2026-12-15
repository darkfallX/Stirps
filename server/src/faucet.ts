// Devnet SOL for judges, from a dedicated faucet wallet that holds nothing but
// devnet SOL and has no authority over the program. No npm dependencies: the
// transfer is a hand-built legacy transaction signed with node:crypto Ed25519.
//
// Legacy message layout (150 bytes for one transfer):
//   header [1 required signature, 0 read-only signed, 1 read-only unsigned]
//   keys   shortvec(3) [from (signer, writable), to (writable), System Program]
//   recent blockhash (32)
//   instructions shortvec(1) [program index 2, accounts shortvec(2) [0, 1],
//                             data shortvec(12) [u32 LE 2 (Transfer), u64 LE lamports]]
// Wire: shortvec(1) ‖ signature(64) ‖ message, 215 bytes.
import { base58Decode, base58Encode, decodePubkey } from './base58.ts';
import { makePassSigner } from './pass.ts';
import type { RpcCall } from './sgt.ts';

/** 0.15 devnet SOL: ten-plus level-1 commits on FAIR or ROOT, with rent. */
export const FAUCET_LAMPORTS = 150_000_000n;

export interface Faucet {
  publicKey: string;
  sign: (message: Uint8Array) => Uint8Array;
}

export function makeFaucet(seed: Uint8Array | null): Faucet | null {
  if (!seed) return null;
  const s = makePassSigner(seed);
  return { publicKey: s.publicKey, sign: s.sign };
}

const u32le = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const u64le = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** The message bytes the faucet signs. */
export function transferMessage(from: string, to: string, lamports: bigint, recentBlockhash: string): Uint8Array {
  const blockhash = base58Decode(recentBlockhash);
  if (blockhash.length !== 32) throw new Error('bad blockhash');
  const system = new Uint8Array(32);
  return concat(
    Uint8Array.from([1, 0, 1]),
    Uint8Array.from([3]),
    decodePubkey(from),
    decodePubkey(to),
    system,
    blockhash,
    Uint8Array.from([1, 2, 2, 0, 1, 12]),
    u32le(2),
    u64le(lamports),
  );
}

/** Signed wire transaction (215 bytes) and its signature (the transaction id). */
export function buildTransfer(faucet: Faucet, to: string, lamports: bigint, recentBlockhash: string): { wire: Uint8Array; signature: string } {
  const message = transferMessage(faucet.publicKey, to, lamports, recentBlockhash);
  const sig = faucet.sign(message);
  return { wire: concat(Uint8Array.from([1]), sig, message), signature: base58Encode(sig) };
}

/** Sends one drip on devnet; resolves with the transaction signature. */
export async function sendDrip(rpc: RpcCall, faucet: Faucet, to: string, lamports: bigint = FAUCET_LAMPORTS): Promise<string> {
  const bh = (await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])) as { value?: { blockhash?: string } } | null;
  const blockhash = bh?.value?.blockhash;
  if (!blockhash) throw new Error('no blockhash');
  const { wire, signature } = buildTransfer(faucet, to, lamports, blockhash);
  const sent = await rpc('sendTransaction', [
    Buffer.from(wire).toString('base64'),
    { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed' },
  ]);
  if (typeof sent !== 'string') throw new Error('unexpected sendTransaction result');
  return sent || signature;
}

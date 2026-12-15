// Typed configuration. The only file that reads `.env`.
//
// Secrets (CG_PRO_KEY, SEEKER_PASS_SIGNER_SECRET) are never logged, never put
// in error messages, and never sent in responses. `redact()` scrubs them from
// any string that might leave the process.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Cluster = 'mainnet' | 'devnet' | 'localnet';

export interface Config {
  port: number;
  cluster: Cluster;
  programId: string;
  dbPath: string;
  solanaMainnetRpc: string;
  solanaDevnetRpc: string;
  /** CoinGecko. `key` is a secret; keep it inside the client. */
  coingecko: { base: string; header: string; key: string } | null;
  /** Raw 32-byte Ed25519 seed for the pass signer, or null to generate an ephemeral one. */
  passSignerSeed: Uint8Array | null;
  /** Raw 32-byte seed of the dedicated devnet faucet wallet, or null (faucet off). Secret, never logged. */
  faucetSeed: Uint8Array | null;
  devnetJudgeCodes: string[];
  trustProxy: boolean;
  sniperPollMs: number;
}

const SERVER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ENV_FILE = resolve(SERVER_ROOT, '..', '.env');

/** Parses KEY=VALUE lines. Never prints anything. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2] ?? '';
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1] as string] = v;
  }
  return out;
}

/** Fills `process.env` from the repo's `.env` for keys that are not already set. */
export function loadDotEnv(path: string = DEFAULT_ENV_FILE, env: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(path)) return;
  const parsed = parseEnvFile(readFileSync(path, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    if (env[k] === undefined || env[k] === '') env[k] = v;
  }
}

/** Decodes a 32-byte Ed25519 seed from hex, base64, or a 64-byte keypair (seed first). */
export function decodeSeed(value: string): Uint8Array {
  const s = value.trim();
  let bytes: Uint8Array;
  if (/^\[[\d,\s]+\]$/.test(s)) {
    bytes = Uint8Array.from(JSON.parse(s) as number[]);
  } else if (/^[0-9a-fA-F]+$/.test(s) && (s.length === 64 || s.length === 128)) {
    bytes = Uint8Array.from(Buffer.from(s, 'hex'));
  } else {
    bytes = Uint8Array.from(Buffer.from(s, 'base64'));
  }
  if (bytes.length === 64) bytes = bytes.slice(0, 32);
  if (bytes.length !== 32) throw new Error('SEEKER_PASS_SIGNER_SECRET must be a 32-byte seed (hex or base64) or a 64-byte keypair');
  return bytes;
}

function asCluster(v: string | undefined): Cluster {
  if (v === undefined || v === '') return 'devnet';
  if (v === 'mainnet' || v === 'devnet' || v === 'localnet') return v;
  throw new Error('CLUSTER must be mainnet, devnet or localnet');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const key = env.CG_PRO_KEY ?? '';
  const base = (env.CG_BASE ?? '').replace(/\/+$/, '');
  const header = env.CG_HEADER ?? '';
  const coingecko =
    key && base && header ? { base: /\/api\/v3$/.test(base) ? base : `${base}/api/v3`, header, key } : null;

  const dbPath = env.DB_PATH === ':memory:' ? ':memory:' : resolve(SERVER_ROOT, env.DB_PATH || './data/stirps.sqlite');
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });

  return {
    port: Number(env.PORT || 8787),
    cluster: asCluster(env.CLUSTER),
    programId: env.STIRPS_PROGRAM_ID || 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy',
    dbPath,
    solanaMainnetRpc: env.SOLANA_MAINNET_RPC || 'https://api.mainnet-beta.solana.com',
    solanaDevnetRpc: env.SOLANA_DEVNET_RPC || 'https://api.devnet.solana.com',
    coingecko,
    passSignerSeed: env.SEEKER_PASS_SIGNER_SECRET ? decodeSeed(env.SEEKER_PASS_SIGNER_SECRET) : null,
    faucetSeed: env.DEVNET_FAUCET_SECRET ? decodeSeed(env.DEVNET_FAUCET_SECRET) : null,
    devnetJudgeCodes: (env.DEVNET_JUDGE_CODES ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    sniperPollMs: Number(env.SNIPER_POLL_MS || 120_000),
  };
}

/** Replaces every occurrence of each secret with `[redacted]`. */
export function redact(text: string, secrets: Array<string | undefined | null>): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join('[redacted]');
  }
  return out;
}

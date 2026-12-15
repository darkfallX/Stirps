import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base58Encode, decodePubkey } from '../src/base58.ts';
import { openDb } from '../src/db.ts';
import type { Config } from '../src/env.ts';
import { rawPublicKey } from '../src/pass.ts';
import { TOKEN_2022_PROGRAM } from '../src/sgt.ts';

const SGT_MINT = '5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj';
const PYUSD = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FIXTURES = resolve(REPO, 'crates', 'stirps-core', 'tests', 'fixtures');

export function fixture(name: string): Uint8Array {
  return Uint8Array.from(Buffer.from(readFileSync(resolve(FIXTURES, `${name}.hex`), 'utf8').trim(), 'hex'));
}

export function fixtureMeta(key: string): string {
  const line = readFileSync(resolve(FIXTURES, 'sgt_token_account.meta.txt'), 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${key}=`));
  if (!line) throw new Error(`no ${key} in meta`);
  return line.slice(key.length + 1).trim();
}

/** A fake CoinGecko key used only in tests, so we can prove it never leaks. */
export const TEST_CG_KEY = 'TEST-SECRET-KEY-should-never-appear-1234567890';

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    cluster: 'devnet',
    programId: 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy',
    dbPath: ':memory:',
    solanaMainnetRpc: 'http://rpc.invalid',
    solanaDevnetRpc: 'http://rpc.invalid',
    coingecko: { base: 'https://pro-api.coingecko.test/api/v3', header: 'x-cg-pro-api-key', key: TEST_CG_KEY },
    passSignerSeed: new Uint8Array(32).fill(9),
    faucetSeed: null,
    devnetJudgeCodes: [],
    trustProxy: false,
    sniperPollMs: 0,
    ...over,
  };
}

export const memDb = () => openDb(':memory:');

/** A wallet that can sign like a phone would. */
export function testWallet() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = rawPublicKey(publicKey);
  return {
    address: base58Encode(raw),
    raw,
    sign: (message: string | Uint8Array) =>
      Uint8Array.from(sign(null, typeof message === 'string' ? Buffer.from(message, 'utf8') : message, privateKey)),
  };
}

/** A programmable fetch that records calls and serves JSON by path. */
export function fakeFetch(handler: (url: string, init?: RequestInit) => { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
    const r = await handler(url, init);
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fn, calls };
}

export function clock(start = Date.parse('2026-12-13T12:00:00Z')) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms), set: (v: number) => (t = v) };
}

/** Fake mainnet RPC serving the real fixtures, with the token account owned by `wallet`. */
export function fixtureRpc(walletRaw: Uint8Array, opts: { withSgt?: boolean } = {}) {
  const ta = Uint8Array.from(fixture('sgt_token_account'));
  ta.set(walletRaw, 32); // the phone's wallet now holds this real SGT
  const pyusdAcct = Uint8Array.from(ta);
  pyusdAcct.set(decodePubkey(PYUSD), 0); // a non-SGT Token-2022 holding
  const calls: string[] = [];
  const rpc = async (method: string, params: unknown[]) => {
    calls.push(method);
    if (method === 'getTokenAccountsByOwner') {
      const accts = [{ pubkey: 'BLJGXXKnNdZEaXTGqZaaNoZ1UkkbD1dXht8DjVz2eeZV', account: { owner: TOKEN_2022_PROGRAM, data: [Buffer.from(pyusdAcct).toString('base64'), 'base64'] } }];
      if (opts.withSgt !== false) accts.push({ pubkey: 'BLJGXXKnNdZEaXTGqZaaNoZ1UkkbD1dXht8DjVz2eeZV', account: { owner: TOKEN_2022_PROGRAM, data: [Buffer.from(ta).toString('base64'), 'base64'] } });
      return { value: accts };
    }
    if (method === 'getMultipleAccounts') {
      const mints = params[0] as string[];
      return {
        value: mints.map((m) =>
          m === SGT_MINT
            ? { owner: TOKEN_2022_PROGRAM, data: [Buffer.from(fixture('sgt_mint')).toString('base64'), 'base64'] }
            : m === PYUSD
              ? { owner: TOKEN_2022_PROGRAM, data: [Buffer.from(fixture('non_sgt_token2022_mint')).toString('base64'), 'base64'] }
              : null,
        ),
      };
    }
    throw new Error(`unexpected ${method}`);
  };
  return { rpc, calls };
}


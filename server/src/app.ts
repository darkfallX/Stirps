// HTTP routes. `createServerApp(deps).handle(req)` is pure request -> response,
// so tests run without binding a port; `nodeHandler` adapts it to node:http.
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { base58Decode, decodePubkey, isPubkey } from './base58.ts';
import type { CoinGecko } from './coingecko.ts';
import { ATTRIBUTION, CoinGeckoError, arr, normalisePool, num, obj, str } from './coingecko.ts';
import { hitRateLimit } from './db.ts';
import type { Db } from './db.ts';
import type { Config } from './env.ts';
import { redact } from './env.ts';
import type { PushTransport } from './notifications.ts';
import { registrationStatus, upsertRegistration, validateRegistration } from './notifications.ts';
import type { PassSigner } from './pass.ts';
import { CLUSTER_TAG, JUDGE_BANNER, consumeChallenge, createChallenge, issuePass, judgePseudoMint, useJudgeCode } from './pass.ts';
import type { RpcCall } from './sgt.ts';
import { findSeekerGenesisTokens } from './sgt.ts';
import { boardSummary, rowToReceipt, runSniperCycle } from './sniper.ts';
import { FAUCET_LAMPORTS, makeFaucet, sendDrip } from './faucet.ts';
import { findSkrName } from './skr.ts';

const FAVICON = new Uint8Array(readFileSync(new URL('./favicon.png', import.meta.url)));

export interface AppRequest {
  method: string;
  path: string;
  query?: URLSearchParams;
  body?: unknown;
  ip?: string;
}

export interface AppResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface AppDeps {
  config: Config;
  db: Db;
  cg: CoinGecko;
  signer: PassSigner;
  mainnetRpc: RpcCall;
  /** Devnet RPC for the faucet; without it the faucet answers 503. */
  devnetRpc?: RpcCall;
  now?: () => number;
  push?: PushTransport;
  log?: (msg: string) => void;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const bad = (message: string) => new HttpError(400, 'BAD_REQUEST', message);

function field(body: unknown, key: string): unknown {
  return body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined;
}

function requirePubkey(body: unknown, key: string): string {
  const v = field(body, key);
  if (!isPubkey(v)) throw bad(`${key} must be a Solana address`);
  return v;
}

/** Accepts a 64-byte signature as base58 or base64. */
function requireSignature(body: unknown): Uint8Array {
  const v = field(body, 'signature');
  if (typeof v !== 'string' || v.length < 64 || v.length > 128) throw bad('signature must be base58 or base64');
  try {
    const b = base58Decode(v);
    if (b.length === 64) return b;
  } catch {
    // fall through to base64
  }
  const b = Buffer.from(v, 'base64');
  if (b.length !== 64) throw bad('signature must be 64 bytes');
  return Uint8Array.from(b);
}

function requireNonce(body: unknown): string {
  const v = field(body, 'nonce');
  if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) throw bad('nonce must be the 64-character hex nonce from /api/auth/challenge');
  return v;
}

const CHALLENGE_ERRORS: Record<string, [number, string]> = {
  UNKNOWN_NONCE: [401, 'Unknown sign-in nonce. Ask for a new challenge.'],
  NONCE_WALLET_MISMATCH: [401, 'This nonce was issued to another wallet.'],
  NONCE_EXPIRED: [401, 'The sign-in challenge expired. Ask for a new one.'],
  NONCE_USED: [401, 'This sign-in challenge was already used.'],
  BAD_SIGNATURE: [401, 'The signature does not match this wallet and message.'],
};

export function createServerApp(deps: AppDeps) {
  const { config, db, cg, signer } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const faucet = makeFaucet(config.faucetSeed);
  const sniper = { running: false, lastPollAt: null as number | null, lastRefreshRequestAt: 0, lastResult: null as unknown };

  const withAttribution = (body: Record<string, unknown>, fetchedAt: number, stale = false) => ({
    ...body,
    attribution: ATTRIBUTION,
    fetchedAt,
    ...(stale ? { stale: true } : {}),
  });

  async function runSniper(opts?: { limit?: number; pages?: number }) {
    if (sniper.running) return null;
    sniper.running = true;
    try {
      const r = await runSniperCycle({ db, cg, now, log }, opts);
      sniper.lastPollAt = r.at;
      sniper.lastResult = r;
      return r;
    } finally {
      sniper.running = false;
    }
  }

  function passCluster(kind: 'seeker' | 'judge'): number {
    const tag = CLUSTER_TAG[config.cluster];
    if (tag === null) {
      throw kind === 'judge'
        ? new HttpError(403, 'JUDGE_PASS_DISABLED', 'Judge passes exist only on devnet.')
        : new HttpError(403, 'PASS_DEVNET_ONLY', 'Seeker passes are for the devnet build; mainnet checks the SGT on chain.');
    }
    return tag;
  }

  function verifyChallenge(body: unknown, wallet: string) {
    const r = consumeChallenge(db, { wallet, nonce: requireNonce(body), signature: requireSignature(body) }, now());
    if (!r.ok) {
      const [status, message] = CHALLENGE_ERRORS[r.error] ?? [401, 'Sign-in failed.'];
      throw new HttpError(status, r.error, message);
    }
  }

  async function sgtLookup(wallet: string) {
    const key = `sgt:${wallet}`;
    const row = db.prepare('SELECT body_json, expires_at FROM http_cache WHERE cache_key = ?').get(key) as
      | { body_json: string; expires_at: number }
      | undefined;
    if (row && row.expires_at > now()) return JSON.parse(row.body_json) as Awaited<ReturnType<typeof findSeekerGenesisTokens>>;
    let found;
    try {
      found = await findSeekerGenesisTokens(deps.mainnetRpc, wallet);
    } catch {
      throw new HttpError(502, 'RPC_UNAVAILABLE', 'Could not reach Solana mainnet to check the Seeker Genesis Token.');
    }
    const t = now();
    db.prepare(
      `INSERT INTO http_cache (cache_key, body_json, fetched_at, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET body_json = excluded.body_json, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
    ).run(key, JSON.stringify(found), t, t + 60_000);
    return found;
  }

  /** Verified `.skr` main domain (two mainnet getAccountInfo calls), cached 10 minutes. Null on any failure. */
  async function skrLookup(wallet: string): Promise<string | null> {
    const key = `skr:${wallet}`;
    const row = db.prepare('SELECT body_json, expires_at FROM http_cache WHERE cache_key = ?').get(key) as
      | { body_json: string; expires_at: number }
      | undefined;
    if (row && row.expires_at > now()) return JSON.parse(row.body_json) as string | null;
    const name = await findSkrName(deps.mainnetRpc, wallet, Math.floor(now() / 1000));
    const t = now();
    db.prepare(
      `INSERT INTO http_cache (cache_key, body_json, fetched_at, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET body_json = excluded.body_json, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
    ).run(key, JSON.stringify(name), t, t + 10 * 60_000);
    return name;
  }

  type Handler = (req: AppRequest, params: Record<string, string>) => Promise<AppResponse> | AppResponse;
  const routes: Array<{ method: string; pattern: RegExp; keys: string[]; handler: Handler }> = [];
  const route = (method: string, path: string, handler: Handler) => {
    const keys: string[] = [];
    const pattern = new RegExp(
      '^' +
        path.replace(/:([a-zA-Z]+)/g, (_, k: string) => {
          keys.push(k);
          return '([^/]+)';
        }) +
        '$',
    );
    routes.push({ method, pattern, keys, handler });
  };

  // ---------------------------------------------------------------- health
  // The app's icon: wallets show it during sign-in and signing (MWA identity uri + "favicon.png").
  route('GET', '/favicon.png', () => ({
    status: 200,
    body: FAVICON,
    headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
  }));

  route('GET', '/health', () => ({
    status: 200,
    body: {
      ok: true,
      coingeckoConfigured: cg.configured,
      passSignerPubkey: signer.publicKey,
      passSignerEphemeral: signer.ephemeral,
      programId: config.programId,
      cluster: config.cluster,
      faucetConfigured: !!faucet && !!deps.devnetRpc,
      faucetPubkey: faucet?.publicKey ?? null,
      sniperPoolsCount: Number((db.prepare('SELECT COUNT(*) AS n FROM sniper_pools').get() as { n: number }).n),
      lastPollAt: sniper.lastPollAt,
    },
  }));

  // ---------------------------------------------------------------- CoinGecko
  route('GET', '/api/prices', async () => {
    const r = await cg.get('/simple/price?ids=solana,usd-coin&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true', 25_000);
    const d = obj(r.data);
    const coin = (id: string) => {
      const c = obj(d[id]);
      return { usd: num(c.usd), change24hPct: num(c.usd_24h_change), lastUpdatedAt: num(c.last_updated_at) };
    };
    return { status: 200, body: withAttribution({ sol: coin('solana'), usdc: coin('usd-coin') }, r.fetchedAt, r.stale) };
  });

  route('GET', '/api/tokens/:address', async (_req, p) => {
    const address = p.address as string;
    if (!isPubkey(address)) throw bad('address must be a Solana address');
    const base = `/onchain/networks/solana/tokens/${address}`;
    const token = await cg.get(`${base}?include=top_pools`, 30_000, { allow404: true });
    if (token.data === null) throw new HttpError(404, 'TOKEN_NOT_FOUND', 'CoinGecko has no data for this token yet.');
    const [info, holders] = await Promise.all([
      cg.get(`${base}/info`, 60_000, { allow404: true }),
      cg.get(`${base}/top_holders`, 60_000, { allow404: true }),
    ]);
    const t = obj(obj(token.data).data);
    const a = obj(t.attributes);
    const ia = obj(obj(obj(info.data).data).attributes);
    const topPoolId = str(obj(arr(obj(obj(t.relationships).top_pools).data)[0]).id);
    const topPool = topPoolId?.replace(/^solana_/, '') ?? null;
    let ohlcv: Array<{ t: number; o: number | null; h: number | null; l: number | null; c: number | null; v: number | null }> | null = null;
    if (topPool) {
      const o = await cg.get(`/onchain/networks/solana/pools/${topPool}/ohlcv/hour?aggregate=1&limit=24`, 60_000, { allow404: true });
      ohlcv = arr(obj(obj(obj(o.data).data).attributes).ohlcv_list).map((row) => {
        const x = arr(row);
        return { t: num(x[0]) ?? 0, o: num(x[1]), h: num(x[2]), l: num(x[3]), c: num(x[4]), v: num(x[5]) };
      });
    }
    const holderRows = arr(obj(obj(obj(holders.data).data).attributes).holders).map((h) => {
      const x = obj(h);
      return { rank: num(x.rank), address: str(x.address), label: str(x.label), amount: num(x.amount), percentage: num(x.percentage), valueUsd: num(x.value) };
    });
    return {
      status: 200,
      body: withAttribution(
        {
          address,
          name: str(a.name),
          symbol: str(a.symbol),
          decimals: num(a.decimals),
          imageUrl: str(a.image_url),
          priceUsd: num(a.price_usd),
          fdvUsd: num(a.fdv_usd),
          marketCapUsd: num(a.market_cap_usd),
          liquidityUsd: num(a.total_reserve_in_usd),
          volume24hUsd: num(obj(a.volume_usd).h24),
          holders: { count: num(obj(ia.holders).count), distributionPct: obj(ia.holders).distribution_percentage ?? null },
          launchpad: ia.launchpad_details ?? a.launchpad_details ?? null,
          mintAuthority: str(ia.mint_authority),
          freezeAuthority: str(ia.freeze_authority),
          topPool,
          topHolders: holderRows,
          ohlcvHourly: ohlcv,
        },
        token.fetchedAt,
        token.stale || info.stale || holders.stale,
      ),
    };
  });

  route('GET', '/api/comparables', async () => {
    const [fresh, trending] = await Promise.all([
      cg.get('/onchain/networks/solana/new_pools?include=base_token&page=1', 60_000),
      cg.get('/onchain/networks/solana/trending_pools?include=base_token&page=1', 60_000),
    ]);
    const pick = (r: typeof fresh, source: string) =>
      arr(obj(r.data).data)
        .map((p) => ({ ...normalisePool(p), source }))
        .filter((p) => p.liquidityUsd !== null);
    return {
      status: 200,
      body: withAttribution(
        { pools: [...pick(trending, 'trending'), ...pick(fresh, 'new')] },
        Math.min(fresh.fetchedAt, trending.fetchedAt),
        fresh.stale || trending.stale,
      ),
    };
  });

  // ---------------------------------------------------------------- Sniper Board
  route('GET', '/api/sniper-board', () => {
    const rows = (db.prepare("SELECT * FROM sniper_pools WHERE pool_kind = 'launch' ORDER BY analyzed_at DESC LIMIT 100").all() as Array<Record<string, number | string | null>>).map(
      (r) => rowToReceipt(r),
    );
    return {
      status: 200,
      body: { summary: boardSummary(rows), receipts: rows, lastPollAt: sniper.lastPollAt, attribution: ATTRIBUTION, fetchedAt: now() },
    };
  });

  route('GET', '/api/sniper-board/:pool', (_req, p) => {
    if (!isPubkey(p.pool)) throw bad('pool must be a Solana address');
    const row = db.prepare('SELECT * FROM sniper_pools WHERE pool_address = ?').get(p.pool) as Record<string, number | string | null> | undefined;
    if (!row) throw new HttpError(404, 'NOT_ANALYZED', 'This pool is not on the Sniper Board yet.');
    return { status: 200, body: { receipt: rowToReceipt(row, true), attribution: ATTRIBUTION, fetchedAt: now() } };
  });

  route('POST', '/api/sniper-board/refresh', () => {
    const t = now();
    const wait = sniper.lastRefreshRequestAt + 30_000 - t;
    if (wait > 0) {
      return { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'One refresh every 30 seconds.' }, retryAfterMs: wait } };
    }
    sniper.lastRefreshRequestAt = t;
    if (sniper.running) return { status: 202, body: { started: false, running: true } };
    void runSniper().catch((e: unknown) => log(`sniper refresh failed: ${e instanceof Error ? e.message : 'error'}`));
    return { status: 202, body: { started: true } };
  });

  // ---------------------------------------------------------------- SGT and passes
  route('GET', '/api/sgt/:wallet', async (_req, p) => {
    const wallet = p.wallet as string;
    if (!isPubkey(wallet)) throw bad('wallet must be a Solana address');
    // The Seeker ID is a bonus: looked up alongside, never able to fail the SGT check.
    const [found, skrName] = await Promise.all([sgtLookup(wallet), skrLookup(wallet)]);
    const first = found[0];
    return {
      status: 200,
      body: first
        ? { verified: true, sgtMint: first.mint, memberNumber: first.memberNumber, count: found.length, skrName }
        : { verified: false, skrName },
    };
  });

  // ---------------------------------------------------------------- devnet faucet
  route('POST', '/api/devnet/faucet', async (req) => {
    if (config.cluster === 'mainnet') throw new HttpError(403, 'FAUCET_DEVNET_ONLY', 'The faucet only runs on devnet.');
    if (!faucet || !deps.devnetRpc) throw new HttpError(503, 'FAUCET_UNAVAILABLE', 'The devnet faucet is not set up on this server. Try https://faucet.solana.com');
    const wallet = requirePubkey(req.body, 'wallet');
    if (wallet === faucet.publicKey) throw bad('wallet must not be the faucet itself');
    const day = 24 * 60 * 60_000;
    if (!hitRateLimit(db, `faucet-ip:${req.ip ?? 'unknown'}`, 15, day, now())) {
      throw new HttpError(429, 'RATE_LIMITED', 'Faucet limit reached from this network. Try https://faucet.solana.com');
    }
    const walletKey = `faucet-wallet:${wallet}`;
    if (!hitRateLimit(db, walletKey, 1, day, now())) {
      throw new HttpError(429, 'RATE_LIMITED', 'This wallet already got devnet SOL in the last 24 hours. Try https://faucet.solana.com');
    }
    try {
      const signature = await sendDrip(deps.devnetRpc, faucet, wallet, FAUCET_LAMPORTS);
      return {
        status: 200,
        body: { signature, lamports: Number(FAUCET_LAMPORTS), explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet` },
      };
    } catch (e) {
      // A failed send must not cost the wallet its daily drip; the IP count stays to bound retries.
      db.prepare('DELETE FROM judge_rate_limits WHERE key = ?').run(walletKey);
      log(`faucet send failed: ${e instanceof Error ? e.message.slice(0, 200) : 'error'}`);
      throw new HttpError(502, 'FAUCET_SEND_FAILED', 'Could not send devnet SOL right now. Try again in a minute, or use https://faucet.solana.com');
    }
  });

  route('POST', '/api/auth/challenge', (req) => {
    const wallet = requirePubkey(req.body, 'wallet');
    if (!hitRateLimit(db, `challenge-ip:${req.ip ?? 'unknown'}`, 60, 10 * 60_000, now())) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many sign-in requests. Try again in a few minutes.');
    }
    return { status: 200, body: createChallenge(db, wallet, now(), config.cluster) };
  });

  route('POST', '/api/pass/seeker', async (req) => {
    const cluster = passCluster('seeker');
    const wallet = requirePubkey(req.body, 'wallet');
    const launch = requirePubkey(req.body, 'launch');
    const wanted = field(req.body, 'sgtMint');
    if (wanted !== undefined && !isPubkey(wanted)) throw bad('sgtMint must be a Solana address');
    if (!hitRateLimit(db, `pass-ip:${req.ip ?? 'unknown'}`, 30, 10 * 60_000, now())) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many pass requests. Try again in a few minutes.');
    }
    verifyChallenge(req.body, wallet);
    const found = await sgtLookup(wallet);
    const sgt = wanted ? found.find((f) => f.mint === wanted) : found[0];
    if (!sgt) {
      throw new HttpError(403, 'NO_SEEKER_GENESIS_TOKEN', 'This wallet holds no Seeker Genesis Token on mainnet.');
    }
    const pass = issuePass(signer, {
      kind: 'seeker',
      programId: config.programId,
      cluster,
      launch,
      buyer: wallet,
      mint: decodePubkey(sgt.mint),
      nowSecs: Math.floor(now() / 1000),
    });
    return { status: 200, body: { ...pass, memberNumber: sgt.memberNumber }, headers: { 'cache-control': 'no-store' } };
  });

  route('POST', '/api/pass/judge', (req) => {
    const cluster = passCluster('judge');
    const wallet = requirePubkey(req.body, 'wallet');
    const launch = requirePubkey(req.body, 'launch');
    const code = field(req.body, 'code');
    if (typeof code !== 'string' || code.length < 8 || code.length > 64) throw bad('code must be a judge code');
    verifyChallenge(req.body, wallet);
    const used = useJudgeCode(db, code, req.ip ?? 'unknown', now());
    if (!used.ok) {
      const status = used.error === 'RATE_LIMITED' ? 429 : 403;
      throw new HttpError(status, used.error, used.error === 'RATE_LIMITED' ? 'Too many judge pass requests.' : 'This judge code is not valid.');
    }
    const pass = issuePass(signer, {
      kind: 'judge',
      programId: config.programId,
      cluster,
      launch,
      buyer: wallet,
      mint: judgePseudoMint(code),
      nowSecs: Math.floor(now() / 1000),
    });
    return { status: 200, body: { ...pass, banner: JUDGE_BANNER }, headers: { 'cache-control': 'no-store' } };
  });

  // ---------------------------------------------------------------- notifications
  route('POST', '/api/notifications/register', (req) => {
    const v = validateRegistration(req.body);
    if (!v.ok) throw bad(v.error);
    if (!hitRateLimit(db, `push-ip:${req.ip ?? 'unknown'}`, 30, 10 * 60_000, now())) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many registrations.');
    }
    upsertRegistration(db, v.value, now());
    return { status: 200, body: { ok: true } };
  });

  route('GET', '/api/notifications/status', () => ({ status: 200, body: registrationStatus(db) }));

  // ---------------------------------------------------------------- dispatch
  async function handle(req: AppRequest): Promise<AppResponse> {
    try {
      let methodMismatch = false;
      for (const r of routes) {
        const m = r.pattern.exec(req.path);
        if (!m) continue;
        if (r.method !== req.method) {
          methodMismatch = true;
          continue;
        }
        const params: Record<string, string> = {};
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1] as string)));
        return await r.handler(req, params);
      }
      if (methodMismatch) return { status: 405, body: { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' } } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such route.' } } };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: { code: e.code, message: e.message } } };
      if (e instanceof CoinGeckoError) {
        const status = e.status === 404 ? 404 : e.status === 429 ? 503 : 502;
        return { status, body: { error: { code: 'UPSTREAM_COINGECKO', message: `CoinGecko is unavailable right now (HTTP ${e.status}).` } } };
      }
      log(`internal error: ${redact(e instanceof Error ? (e.stack ?? e.message) : String(e), [config.coingecko?.key])}`);
      return { status: 500, body: { error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } } };
    }
  }

  // ---------------------------------------------------------------- node:http adapter
  const BODY_LIMIT = 16 * 1024;
  const COMMON_HEADERS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'x-content-type-options': 'nosniff',
  };

  async function readJson(req: IncomingMessage): Promise<unknown> {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > BODY_LIMIT) throw new HttpError(413, 'BODY_TOO_LARGE', 'Request body is too large.');
      chunks.push(chunk as Buffer);
    }
    if (!size) return undefined;
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw bad('Body must be JSON.');
    }
  }

  async function nodeHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (r: AppResponse) => {
      res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8', ...COMMON_HEADERS, ...(r.headers ?? {}) });
      // Binary bodies (the wallet icon) go out as-is; everything else is JSON.
      res.end(r.body instanceof Uint8Array ? r.body : JSON.stringify(r.body));
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, COMMON_HEADERS);
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim() : '';
    const ip = forwarded || req.socket.remoteAddress || 'unknown';
    try {
      const body = req.method === 'POST' ? await readJson(req) : undefined;
      send(await handle({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body, ip }));
    } catch (e) {
      if (e instanceof HttpError) send({ status: e.status, body: { error: { code: e.code, message: e.message } } });
      else send({ status: 500, body: { error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } } });
    }
  }

  return { handle, nodeHandler, runSniper, sniperState: sniper };
}

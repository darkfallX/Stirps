// Typed client for the Stirps server. No React Native imports (tested with Node).
// The app never talks to CoinGecko directly and never holds an API key.

export const DEFAULT_SERVER_URL = 'http://127.0.0.1:8787'
export const ATTRIBUTION = 'Data by CoinGecko API'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

// ------------------------------------------------------------------ response types

export interface Health {
  ok: boolean
  coingeckoConfigured: boolean
  passSignerPubkey: string
  passSignerEphemeral: boolean
  programId: string
  cluster: 'mainnet' | 'devnet' | 'localnet'
  sniperPoolsCount: number
  lastPollAt: number | null
}

export interface Attributed {
  attribution: string
  fetchedAt: number
  stale?: boolean
}

export interface CoinPrice {
  usd: number | null
  change24hPct: number | null
  lastUpdatedAt: number | null
}

export interface Prices extends Attributed {
  sol: CoinPrice
  usdc: CoinPrice
}

export interface Slice {
  buys: number
  uniqueBuyers: number
  volumeUsd: number
  sharePct: number | null
}

export interface TopBuyer {
  wallet: string
  buys: number
  volumeUsd: number
  sharePct: number
}

export interface SniperReceipt {
  pool: string
  poolKind: 'launch' | 'migration'
  baseToken: string | null
  name: string | null
  symbol: string | null
  dex: string | null
  poolCreatedAt: number | null
  graduated: boolean | null
  graduationCompletedAt: number | null
  first60s: {
    buys: number | null
    uniqueBuyers: number | null
    volumeUsd: number | null
    top1SharePct: number | null
    top3SharePct: number | null
    top5SharePct: number | null
    top10SharePct: number | null
  }
  firstBlock: (Slice & { block: number }) | null
  first2s: Slice | null
  reachedFirstTrade: boolean
  initialPriceUsd: number | null
  currentPriceUsd: number | null
  changeSinceFirstTradePct: number | null
  priceChange24hPct: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
  holders: number | null
  analyzedAt: number | null
  priceUpdatedAt: number | null
  topBuyers?: TopBuyer[]
}

export interface SniperBoard {
  summary: {
    analyzed: number
    completeReceipts: number
    medianTop3SharePct: number | null
    medianTop1SharePct: number | null
    medianFirstBlockSharePct: number | null
    medianFirst2sSharePct: number | null
  }
  receipts: SniperReceipt[]
  lastPollAt: number | null
  attribution: string
  fetchedAt: number
}

export interface TokenInfo extends Attributed {
  address: string
  name: string | null
  symbol: string | null
  decimals: number | null
  imageUrl: string | null
  priceUsd: number | null
  fdvUsd: number | null
  marketCapUsd: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
  holders: { count: number | null; distributionPct: unknown }
  launchpad: unknown
  mintAuthority: string | null
  freezeAuthority: string | null
  topPool: string | null
  topHolders: {
    rank: number | null
    address: string | null
    label: string | null
    amount: number | null
    percentage: number | null
    valueUsd: number | null
  }[]
  ohlcvHourly:
    { t: number; o: number | null; h: number | null; l: number | null; c: number | null; v: number | null }[] | null
}

export interface ComparablePool {
  address: string | null
  name: string | null
  dex: string | null
  baseToken: string | null
  quoteToken: string | null
  createdAt: string | null
  priceUsd: number | null
  fdvUsd: number | null
  marketCapUsd: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
  priceChange24hPct: number | null
  buys24h: number | null
  sells24h: number | null
  source: 'trending' | 'new'
}

export interface Comparables extends Attributed {
  pools: ComparablePool[]
}

/** `skrName`: the wallet's verified `.skr` Seeker ID main domain (mainnet AllDomains), or null. */
export type SgtStatus =
  | { verified: true; sgtMint: string; memberNumber: number; count: number; skrName?: string | null }
  | { verified: false; skrName?: string | null }

export interface Challenge {
  nonce: string
  message: string
  expiresAt: number
}

export interface Pass {
  kind: 'seeker' | 'judge'
  programId: string
  cluster: number
  launch: string
  buyer: string
  mint: string
  expiry: number
  messageBase64: string
  signatureBase64: string
  signerPubkey: string
  memberNumber?: number
  banner?: string
}

// ------------------------------------------------------------------ client

export function normaliseServerUrl(url: string): string {
  const t = url.trim().replace(/\/+$/, '')
  if (!/^https?:\/\/[^\s/]+/.test(t)) throw new ApiError(0, 'BAD_URL', 'Server URL must start with http:// or https://')
  return t
}

export interface ApiOptions {
  baseUrl: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export function createApi(opts: ApiOptions) {
  const base = normaliseServerUrl(opts.baseUrl)
  const doFetch = opts.fetchImpl ?? fetch
  const timeoutMs = opts.timeoutMs ?? 12_000

  async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    let res: Response
    try {
      res = await doFetch(base + path, {
        method,
        headers:
          body === undefined
            ? { accept: 'application/json' }
            : { accept: 'application/json', 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      })
    } catch (e) {
      const aborted = e instanceof Error && e.name === 'AbortError'
      throw new ApiError(
        0,
        aborted ? 'TIMEOUT' : 'OFFLINE',
        aborted ? 'The Stirps server took too long to answer.' : 'Could not reach the Stirps server.',
      )
    } finally {
      clearTimeout(timer)
    }
    let json: unknown = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | null)?.error
      throw new ApiError(
        res.status,
        err?.code ?? `HTTP_${res.status}`,
        err?.message ?? `The server answered HTTP ${res.status}.`,
      )
    }
    if (json === null) throw new ApiError(res.status, 'BAD_RESPONSE', 'The server sent an empty or invalid answer.')
    return json as T
  }

  const enc = encodeURIComponent
  return {
    baseUrl: base,
    health: () => request<Health>('GET', '/health'),
    prices: () => request<Prices>('GET', '/api/prices'),
    sniperBoard: () => request<SniperBoard>('GET', '/api/sniper-board'),
    /** Starts a background scan. 202 when started; ApiError 429 `RATE_LIMITED` within 30 s of the last one. */
    refreshSniperBoard: () => request<{ started: boolean; running?: boolean }>('POST', '/api/sniper-board/refresh', {}),
    sniperReceipt: (pool: string) =>
      request<{ receipt: SniperReceipt; attribution: string; fetchedAt: number }>(
        'GET',
        `/api/sniper-board/${enc(pool)}`,
      ),
    token: (address: string) => request<TokenInfo>('GET', `/api/tokens/${enc(address)}`),
    comparables: () => request<Comparables>('GET', '/api/comparables'),
    sgt: (wallet: string) => request<SgtStatus>('GET', `/api/sgt/${enc(wallet)}`),
    challenge: (wallet: string) => request<Challenge>('POST', '/api/auth/challenge', { wallet }),
    seekerPass: (p: { wallet: string; nonce: string; signature: string; launch: string; sgtMint?: string }) =>
      request<Pass>('POST', '/api/pass/seeker', p),
    judgePass: (p: { wallet: string; nonce: string; signature: string; launch: string; code: string }) =>
      request<Pass>('POST', '/api/pass/judge', p),
    /** Devnet only: the server's faucet wallet sends 0.15 SOL (1 per wallet and 15 per IP per 24 h). */
    requestDevnetSol: (wallet: string) =>
      request<{ signature: string; lamports: number; explorerUrl: string }>('POST', '/api/devnet/faucet', { wallet }),
    registerPush: (p: { token: string; platform: 'android' | 'ios'; wallet?: string; launches?: string[] }) =>
      request<{ ok: true }>('POST', '/api/notifications/register', p),
  }
}

export type StirpsApi = ReturnType<typeof createApi>

/** A user-facing sentence for any error, never a raw code alone. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof Error && e.message) return e.message
  return 'Something went wrong.'
}

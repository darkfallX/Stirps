// Live Raydium CPMM pool for a Stirps launch, read straight from the RPC.
// No React Native imports (tested with Node).
//
// The vault addresses come from the pool_state Stirps stored on the launch
// (Raydium seeds `["pool_vault", pool_state, mint]`), so they don't depend on
// token_0/token_1 order. Vault balances include swap fees Raydium has not yet
// collected, so the spot price here is the vault ratio: exact for a fresh
// pool, within the fee share for a traded one. The screen says so.
import { address, getAddressEncoder, getProgramDerivedAddress } from '@solana/kit'
import { priceSolPerCoin } from './launch-view.ts'
import type { Launch, RpcOptions } from './stirps.ts'
import { NATIVE_MINT, RAYDIUM_CPMM_DEVNET } from './tx.ts'

const enc = getAddressEncoder()

export async function poolVaults(
  poolState: string,
  coinMint: string,
  cpmmProgram: string = RAYDIUM_CPMM_DEVNET.program,
) {
  const ps = enc.encode(address(poolState)) as Uint8Array
  const vault = async (mint: string) =>
    (
      await getProgramDerivedAddress({
        programAddress: address(cpmmProgram),
        seeds: ['pool_vault', ps, enc.encode(address(mint)) as Uint8Array],
      })
    )[0] as string
  const [coinVault, wsolVault] = await Promise.all([vault(coinMint), vault(NATIVE_MINT)])
  return { coinVault, wsolVault }
}

export interface PoolInputs {
  solReserveLamports: bigint | null
  coinReserve: bigint | null
  lpSupply: bigint | null
  solUsd: number | null
}

export interface PoolView {
  solReserveLamports: bigint | null
  coinReserve: bigint | null
  /** Live LP mint supply. 0 after Stirps burned the LP in open_pool. */
  lpSupply: bigint | null
  /** SOL per whole coin from the vaults; null if either side is missing or empty. */
  spotSol: number | null
  spotUsd: number | null
  launchSol: number
  /** Percent change of the spot price against the fixed launch price. */
  vsLaunchPct: number | null
  /** Both sides at the spot price: 2 · SOL reserve · SOL/USD. */
  liquidityUsd: number | null
}

export function poolView(launch: Pick<Launch, 'priceNum' | 'priceDen' | 'coinDecimals'>, i: PoolInputs): PoolView {
  const launchSol = priceSolPerCoin(launch)
  const ok = i.solReserveLamports !== null && i.coinReserve !== null && i.solReserveLamports > 0n && i.coinReserve > 0n
  const sol = ok ? Number(i.solReserveLamports) / 1e9 : null
  const spotSol = ok && sol !== null ? sol / (Number(i.coinReserve) / 10 ** launch.coinDecimals) : null
  const usdOk = i.solUsd !== null && Number.isFinite(i.solUsd) && i.solUsd > 0
  return {
    solReserveLamports: i.solReserveLamports,
    coinReserve: i.coinReserve,
    lpSupply: i.lpSupply,
    spotSol,
    spotUsd: spotSol !== null && usdOk ? spotSol * (i.solUsd as number) : null,
    launchSol,
    vsLaunchPct: spotSol !== null && launchSol > 0 ? (spotSol / launchSol - 1) * 100 : null,
    liquidityUsd: sol !== null && usdOk ? 2 * sol * (i.solUsd as number) : null,
  }
}

async function call<T>(o: RpcOptions, method: string, params: unknown[]): Promise<T | null> {
  const res = await (o.fetchImpl ?? fetch)(o.rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) throw new Error(`Solana RPC answered HTTP ${res.status}.`)
  const j = (await res.json()) as { result?: T; error?: { message?: string } }
  // "could not find account" and similar: an honest null, not a crash.
  if (j.error) return null
  return j.result ?? null
}

const amountOf = (r: { value?: { amount?: string } } | null): bigint | null => {
  const a = r?.value?.amount
  return typeof a === 'string' && /^\d+$/.test(a) ? BigInt(a) : null
}

/** Reserves and LP supply for a PoolOpen launch. Nulls for anything the RPC doesn't have. */
export async function fetchPool(o: RpcOptions, launch: Launch, solUsd: number | null): Promise<PoolView> {
  if (launch.state !== 'PoolOpen')
    return poolView(launch, { solReserveLamports: null, coinReserve: null, lpSupply: null, solUsd })
  const { coinVault, wsolVault } = await poolVaults(launch.poolState, launch.coinMint)
  const [coin, sol, lp] = await Promise.all([
    call<{ value?: { amount?: string } }>(o, 'getTokenAccountBalance', [coinVault, { commitment: 'confirmed' }]),
    call<{ value?: { amount?: string } }>(o, 'getTokenAccountBalance', [wsolVault, { commitment: 'confirmed' }]),
    call<{ value?: { amount?: string } }>(o, 'getTokenSupply', [launch.lpMint, { commitment: 'confirmed' }]),
  ])
  return poolView(launch, {
    solReserveLamports: amountOf(sol),
    coinReserve: amountOf(coin),
    lpSupply: amountOf(lp),
    solUsd,
  })
}

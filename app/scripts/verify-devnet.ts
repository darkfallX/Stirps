// Reads the live devnet deployment with the APP's own decoders (no keys, read-only).
//   node scripts/verify-devnet.ts [rpcUrl]
import { fetchPool } from '../src/solana/pool.ts'
import { fetchLaunches, fetchMintMeta } from '../src/solana/stirps.ts'

const rpcUrl = process.argv[2] ?? 'https://api.devnet.solana.com'
const o = { rpcUrl }
const retry = async <T>(f: () => Promise<T>): Promise<T> => {
  for (let i = 0; ; i++) {
    try {
      return await f()
    } catch (e) {
      if (i >= 5) throw e
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)))
    }
  }
}
const all = await retry(() => fetchLaunches(o))
console.log(`fetchLaunches: ${all.length} launch(es) on ${rpcUrl}`)
for (const { address, launch } of all) {
  const meta = await retry(() => fetchMintMeta(o, launch.coinMint))
  const row: Record<string, unknown> = {
    name: meta?.name,
    symbol: meta?.symbol,
    state: launch.state,
    phones: launch.totalParticipants,
    windowEnd: new Date(Number(launch.windowEnd) * 1000).toISOString(),
    capStar: String(launch.capStar),
  }
  if (launch.state === 'PoolOpen') {
    const pool = await retry(() => fetchPool(o, launch, null))
    Object.assign(row, {
      poolState: launch.poolState,
      lpMint: launch.lpMint,
      lpBurnAmount: String(launch.lpBurnAmount),
      liveLpSupply: String(pool.lpSupply),
      solReserveLamports: String(pool.solReserveLamports),
      coinReserve: String(pool.coinReserve),
      spotVsLaunchPct: pool.vsLaunchPct,
      creatorSolClaimed: launch.creatorSolClaimed,
    })
  }
  console.log(address, JSON.stringify(row))
}

// React Query hooks over the on-chain Stirps reader (devnet RPC, no server needed).
import { useQuery } from '@tanstack/react-query'
import {
  DEFAULT_PROGRAM_ID,
  fetchCommitRecord,
  findCommittedLaunches,
  fetchLaunch,
  fetchLaunches,
  fetchMintMeta,
  judgePseudoMint,
  type Launch,
  type MintMeta,
  type RpcOptions,
} from '../solana/stirps'
import { useWidgetSync } from '../lib/widget'
import { fetchRentExempt } from '../solana/create-launch'
import { fetchPool } from '../solana/pool'
import { ENV_SOLANA_RPC, useSession } from './session'

export const PROGRAM_ID = process.env.EXPO_PUBLIC_PROGRAM_ID || DEFAULT_PROGRAM_ID
const rpcOptions: RpcOptions = { rpcUrl: ENV_SOLANA_RPC, programId: PROGRAM_ID }

async function metasFor(mints: string[]): Promise<Record<string, MintMeta | null>> {
  const unique = [...new Set(mints)]
  const metas = await Promise.all(unique.map((m) => fetchMintMeta(rpcOptions, m).catch(() => null)))
  return Object.fromEntries(unique.map((m, i) => [m, metas[i] ?? null]))
}

/** Every launch of the program, with each coin's on-chain name and symbol when it has them. */
export function useLaunchesQuery() {
  const q = useQuery({
    queryKey: ['launches', PROGRAM_ID],
    queryFn: async () => {
      const launches = await fetchLaunches(rpcOptions)
      const metas = await metasFor(launches.map((l) => l.launch.coinMint))
      return launches.map((l) => ({ ...l, meta: metas[l.launch.coinMint] ?? null }))
    },
    refetchInterval: 20_000,
    retry: 1,
  })
  // Every fresh list also refreshes the Android home-screen widget.
  useWidgetSync(q.data, q.dataUpdatedAt)
  return q
}

export function useLaunchQuery(address: string | null) {
  return useQuery({
    queryKey: ['launch', PROGRAM_ID, address],
    enabled: !!address,
    queryFn: async () => {
      const launch = await fetchLaunch(rpcOptions, address as string)
      if (!launch) return null
      const meta = await fetchMintMeta(rpcOptions, launch.coinMint).catch(() => null)
      return { address: address as string, launch, meta }
    },
    refetchInterval: 10_000,
    retry: 1,
  })
}

/**
 * The mint this session commits with: the Seeker's SGT mint, or the judge
 * pseudo-mint `sha256("STIRPS_JUDGE_MINT" ‖ code)`. Null in watch mode.
 */
export function useMyCommitMint() {
  const { seeker, judgeCode, mode } = useSession()
  return useQuery({
    queryKey: ['my-commit-mint', mode, seeker.kind === 'seeker_verified' ? seeker.sgtMint : null, judgeCode],
    queryFn: async (): Promise<string | null> => {
      if (seeker.kind === 'seeker_verified') return seeker.sgtMint
      if (mode === 'judge' && judgeCode) return judgePseudoMint(judgeCode)
      return null
    },
    staleTime: Infinity,
  })
}

export function useCommitRecordQuery(launchAddress: string | null, mint: string | null | undefined) {
  return useQuery({
    queryKey: ['commit-record', PROGRAM_ID, launchAddress, mint],
    enabled: !!launchAddress && !!mint,
    queryFn: () => fetchCommitRecord(rpcOptions, launchAddress as string, mint as string),
    refetchInterval: 15_000,
    retry: 1,
  })
}

/** Live Raydium reserves and LP supply for a PoolOpen launch. USD figures are added at render with `poolView`. */
export function usePoolQuery(launchAddress: string | null, launch: Launch | null) {
  return useQuery({
    queryKey: ['pool', PROGRAM_ID, launchAddress, launch?.state],
    enabled: !!launchAddress && !!launch && launch.state === 'PoolOpen',
    queryFn: () => fetchPool(rpcOptions, launch as Launch, null),
    refetchInterval: 15_000,
    retry: 1,
  })
}

export type MyRole = 'Created' | 'Committed'

/**
 * Launches this session is part of: created by the connected wallet, or
 * committed to with this phone's SGT (or the judge pseudo-mint), found with
 * one batched getMultipleAccounts over every launch's CommitRecord PDA.
 */
export function useMyLaunches() {
  const { wallet } = useSession()
  const all = useLaunchesQuery()
  const mint = useMyCommitMint()
  const addresses = all.data?.map((l) => l.address) ?? []
  const committed = useQuery({
    queryKey: ['my-commits', PROGRAM_ID, mint.data, addresses.join(',')],
    enabled: !!mint.data && addresses.length > 0,
    queryFn: () => findCommittedLaunches(rpcOptions, addresses, mint.data as string),
    staleTime: 15_000,
    retry: 1,
  })
  const rows = (all.data ?? []).flatMap((l) => {
    const roles: MyRole[] = []
    if (wallet && l.launch.creator === wallet) roles.push('Created')
    if (committed.data?.has(l.address)) roles.push('Committed')
    return roles.length ? [{ ...l, roles }] : []
  })
  return {
    rows,
    isPending: all.isPending || (!!mint.data && addresses.length > 0 && committed.isPending),
    error: all.error ?? committed.error ?? null,
    refetch: () => {
      void all.refetch()
      void committed.refetch()
    },
  }
}

/** Live rent-exempt minimum for an account of `space` bytes (rent differs by cluster and changes over time). */
export function useRentExempt(space: number) {
  return useQuery({
    queryKey: ['rent-exempt', ENV_SOLANA_RPC, space],
    queryFn: () => fetchRentExempt(rpcOptions, space),
    staleTime: 60 * 60_000,
    retry: 1,
  })
}

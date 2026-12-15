import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../lib/api'
import { useSession } from './session'

/** Live SOL/USDC prices from the Stirps server (CoinGecko behind it, cached 25 s). */
export function usePrices() {
  const { api, serverUrl } = useSession()
  return useQuery({ queryKey: ['prices', serverUrl], queryFn: () => api.prices(), refetchInterval: 30_000, retry: 1 })
}

export function useHealth() {
  const { api, serverUrl } = useSession()
  return useQuery({ queryKey: ['health', serverUrl], queryFn: () => api.health(), refetchInterval: 60_000, retry: 1 })
}

export function useSniperBoard() {
  const { api, serverUrl } = useSession()
  return useQuery({
    queryKey: ['sniper-board', serverUrl],
    queryFn: () => api.sniperBoard(),
    refetchInterval: 60_000,
    retry: 1,
  })
}

/** One receipt with its top early buyers. A 404 means the pool was never analysed: no retry. */
export function useSniperReceipt(pool: string | null) {
  const { api, serverUrl } = useSession()
  return useQuery({
    queryKey: ['sniper-receipt', serverUrl, pool],
    enabled: !!pool,
    queryFn: () => api.sniperReceipt(pool as string),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
  })
}

/** CoinGecko token data through the server. 404 = CoinGecko has nothing for this coin yet. */
export function useTokenInfo(mint: string | null) {
  const { api, serverUrl } = useSession()
  return useQuery({
    queryKey: ['token', serverUrl, mint],
    enabled: !!mint,
    queryFn: () => api.token(mint as string),
    refetchInterval: 60_000,
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 400)) && n < 1,
  })
}

/**
 * Asks the server to scan new launches now. The scan runs in the background,
 * so the board is re-read straight away and again 20 s later.
 */
export function useRefreshSniperBoard() {
  const { api, serverUrl } = useSession()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.refreshSniperBoard(),
    onSuccess: () => {
      const key = { queryKey: ['sniper-board', serverUrl] }
      void qc.invalidateQueries(key)
      setTimeout(() => void qc.invalidateQueries(key), 20_000)
    },
  })
}

/** Recent and trending Solana pools from CoinGecko, for pricing a new launch. */
export function useComparables() {
  const { api, serverUrl } = useSession()
  return useQuery({
    queryKey: ['comparables', serverUrl],
    queryFn: () => api.comparables(),
    staleTime: 60_000,
    retry: 1,
  })
}

/** Devnet SOL from the server's faucet; re-reads the wallet balance once it lands. */
export function useDevnetFaucet() {
  const { api, wallet } = useSession()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => {
      if (!wallet) throw new Error('Connect a wallet first')
      return api.requestDevnetSol(wallet)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['balance'] })
      // The transfer confirms a moment after the server returns.
      setTimeout(() => void qc.invalidateQueries({ queryKey: ['balance'] }), 4000)
    },
  })
}

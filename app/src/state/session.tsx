// App session: wallet (Mobile Wallet Adapter), Seeker status, devnet Judge pass,
// and which Stirps server to talk to. The app never holds an API key.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createApi, errorMessage, normaliseServerUrl, type StirpsApi } from '../lib/api'
import { explainError } from '../solana/errors'

const KEY_SERVER = 'stirps.serverUrl'
const KEY_JUDGE = 'stirps.judgeCode'

/** The public Stirps server (HTTPS). `EXPO_PUBLIC_API_URL` overrides it at build time; Profile, Server overrides it on the phone. */
export const LIVE_SERVER_URL = 'https://stirps-production.up.railway.app'
export const ENV_SERVER_URL = process.env.EXPO_PUBLIC_API_URL || LIVE_SERVER_URL
export const ENV_SOLANA_RPC = process.env.EXPO_PUBLIC_SOLANA_RPC || 'https://api.devnet.solana.com'

/** What the app knows about the connected wallet's phone. */
export type SeekerStatus =
  | { kind: 'disconnected' }
  | { kind: 'checking' }
  | { kind: 'seeker_verified'; sgtMint: string; memberNumber: number; skrName: string | null }
  | { kind: 'watch_mode'; skrName: string | null }
  | { kind: 'error'; message: string }

/** How this session may commit: as a Seeker, with a devnet Judge pass, or not at all. */
export type Mode = 'seeker' | 'judge' | 'watch'

export interface Session {
  api: StirpsApi
  serverUrl: string
  setServerUrl: (url: string) => Promise<void>
  resetServerUrl: () => Promise<void>
  wallet: string | null
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  /** Signs UTF-8 text with the wallet (for sign-in challenges). */
  signText: (text: string) => Promise<Uint8Array>
  seeker: SeekerStatus
  recheckSeeker: () => void
  judgeCode: string | null
  setJudgeCode: (code: string) => Promise<void>
  clearJudgeCode: () => Promise<void>
  mode: Mode
}

const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession must be used inside <SessionProvider>')
  return s
}

/** One line for a failed wallet connect: a refusal in the wallet is not an error. */
export function connectError(e: unknown): string {
  const x = explainError(e)
  if (x.kind === 'cancelled') return 'Connection cancelled in wallet. Nothing was shared.'
  return x.kind === 'unknown' ? `Could not connect the wallet: ${errorMessage(e)}` : x.message
}

/** Judge codes look like `judge-xxxxxxxx` (8 to 64 characters, no spaces). */
export function isJudgeCodeShape(code: string): boolean {
  return /^[A-Za-z0-9_-]{8,64}$/.test(code.trim())
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const mw = useMobileWallet()
  const [serverUrl, setServerUrlState] = useState(ENV_SERVER_URL)
  const [judgeCode, setJudgeCodeState] = useState<string | null>(null)
  const wallet = mw.account?.address ? String(mw.account.address) : null

  // Restore persisted settings once.
  useEffect(() => {
    void (async () => {
      try {
        const [url, code] = await Promise.all([AsyncStorage.getItem(KEY_SERVER), AsyncStorage.getItem(KEY_JUDGE)])
        // An http://127.0.0.1 address saved for USB testing can't work in this HTTPS-only build: drop it.
        if (url && /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(url)) await AsyncStorage.removeItem(KEY_SERVER)
        else if (url) setServerUrlState(url)
        if (code) setJudgeCodeState(code)
      } catch {
        // Storage unavailable: keep defaults.
      }
    })()
  }, [])

  const api = useMemo(() => {
    try {
      return createApi({ baseUrl: serverUrl })
    } catch {
      return createApi({ baseUrl: ENV_SERVER_URL })
    }
  }, [serverUrl])

  // Real SGT check through the server (mainnet), re-run whenever the wallet or server changes.
  const sgt = useQuery({
    queryKey: ['sgt', serverUrl, wallet],
    queryFn: () => api.sgt(wallet as string),
    enabled: !!wallet,
    retry: 1,
    staleTime: 60_000,
  })
  const { isPending: sgtPending, isError: sgtIsError, error: sgtError, data: sgtData, refetch: refetchSgt } = sgt
  const seeker = useMemo<SeekerStatus>(() => {
    if (!wallet) return { kind: 'disconnected' }
    if (sgtPending) return { kind: 'checking' }
    if (sgtIsError || !sgtData) return { kind: 'error', message: errorMessage(sgtError) }
    return sgtData.verified
      ? {
          kind: 'seeker_verified',
          sgtMint: sgtData.sgtMint,
          memberNumber: sgtData.memberNumber,
          skrName: sgtData.skrName ?? null,
        }
      : { kind: 'watch_mode', skrName: sgtData.skrName ?? null }
  }, [wallet, sgtPending, sgtIsError, sgtError, sgtData])

  const setServerUrl = useCallback(async (url: string) => {
    const clean = normaliseServerUrl(url)
    setServerUrlState(clean)
    await AsyncStorage.setItem(KEY_SERVER, clean)
  }, [])

  const resetServerUrl = useCallback(async () => {
    setServerUrlState(ENV_SERVER_URL)
    await AsyncStorage.removeItem(KEY_SERVER)
  }, [])

  const setJudgeCode = useCallback(async (code: string) => {
    const clean = code.trim()
    if (!isJudgeCodeShape(clean)) throw new Error('A judge code is 8 to 64 letters, numbers, dashes or underscores.')
    setJudgeCodeState(clean)
    await AsyncStorage.setItem(KEY_JUDGE, clean)
  }, [])

  const clearJudgeCode = useCallback(async () => {
    setJudgeCodeState(null)
    await AsyncStorage.removeItem(KEY_JUDGE)
  }, [])

  const { connect: mwConnect, disconnect: mwDisconnect, signMessage } = mw
  const connect = useCallback(async () => {
    await mwConnect()
  }, [mwConnect])
  const disconnect = useCallback(async () => {
    await mwDisconnect()
  }, [mwDisconnect])
  const signText = useCallback(async (text: string) => signMessage(new TextEncoder().encode(text)), [signMessage])

  // A verified Seeker always commits as a Seeker; a judge code only applies otherwise.
  const mode: Mode = seeker.kind === 'seeker_verified' ? 'seeker' : judgeCode ? 'judge' : 'watch'

  const value = useMemo<Session>(
    () => ({
      api,
      serverUrl,
      setServerUrl,
      resetServerUrl,
      wallet,
      connect,
      disconnect,
      signText,
      seeker,
      recheckSeeker: () => void refetchSgt(),
      judgeCode,
      setJudgeCode,
      clearJudgeCode,
      mode,
    }),
    [
      api,
      serverUrl,
      setServerUrl,
      resetServerUrl,
      wallet,
      connect,
      disconnect,
      signText,
      seeker,
      refetchSgt,
      judgeCode,
      setJudgeCode,
      clearJudgeCode,
      mode,
    ],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

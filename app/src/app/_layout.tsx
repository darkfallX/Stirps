import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from '@expo-google-fonts/inter'
import {
  JetBrainsMono_500Medium,
  JetBrainsMono_700Bold,
  JetBrainsMono_800ExtraBold,
} from '@expo-google-fonts/jetbrains-mono'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type AppIdentity, createSolanaDevnet, MobileWalletProvider } from '@wallet-ui/react-native-kit'
import { useFonts } from 'expo-font'
import { Stack, useRouter } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { onReminderTapped, openedFromReminder } from '../lib/notifications'
import { ENV_SOLANA_RPC, SessionProvider } from '../state/session'
import { color } from '../theme/tokens'

void SplashScreen.preventAutoHideAsync().catch(() => {})

// Devnet only: the program, passes and judge flow all live on devnet.
const cluster = createSolanaDevnet({ url: ENV_SOLANA_RPC })
export const identity: AppIdentity = {
  name: 'Stirps',
  uri: 'https://github.com/darkfallX/Stirps',
  icon: '/darkfallX/Stirps/raw/main/app/assets/images/favicon.png',
}
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } })

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    JetBrainsMono_500Medium,
    JetBrainsMono_700Bold,
    JetBrainsMono_800ExtraBold,
  })
  // If fonts fail or take too long, carry on with system fonts rather than block the app.
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 4000)
    return () => clearTimeout(t)
  }, [])
  const ready = fontsLoaded || !!fontError || timedOut
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {})
  }, [ready])
  if (!ready) return null

  return (
    <QueryClientProvider client={queryClient}>
      <MobileWalletProvider cluster={cluster} identity={identity}>
        <SessionProvider>
          <StatusBar style="dark" />
          <ReminderLinks />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.surfaceSubtle } }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen
              name="launch/[address]"
              options={{
                headerShown: true,
                title: 'Launch',
                headerBackTitle: 'Launches',
                headerShadowVisible: false,
                headerTintColor: color.ink,
                headerStyle: { backgroundColor: color.bgWash },
                headerTitleStyle: { fontFamily: 'Inter_700Bold', fontSize: 17, color: color.ink },
              }}
            />
            <Stack.Screen
              name="sniper/[pool]"
              options={{
                headerShown: true,
                title: 'Sniper receipt',
                headerBackTitle: 'Board',
                headerShadowVisible: false,
                headerTintColor: color.ink,
                headerStyle: { backgroundColor: color.bgWash },
                headerTitleStyle: { fontFamily: 'Inter_700Bold', fontSize: 17, color: color.ink },
              }}
            />
            <Stack.Screen
              name="coin/[mint]"
              options={{
                headerShown: true,
                title: 'Coin',
                headerBackTitle: 'Back',
                headerShadowVisible: false,
                headerTintColor: color.ink,
                headerStyle: { backgroundColor: color.bgWash },
                headerTitleStyle: { fontFamily: 'Inter_700Bold', fontSize: 17, color: color.ink },
              }}
            />
          </Stack>
        </SessionProvider>
      </MobileWalletProvider>
    </QueryClientProvider>
  )
}

/** A tapped launch reminder opens that launch, whether the app was running or not. */
function ReminderLinks() {
  const router = useRouter()
  useEffect(() => {
    const go = (url: string) => router.push(url.replace(/^stirps:\/\//, '/') as never)
    void openedFromReminder().then((url) => url && go(url))
    return onReminderTapped(go)
  }, [router])
  return null
}

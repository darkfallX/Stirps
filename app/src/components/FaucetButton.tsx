import { Linking, Text, View } from 'react-native'
import { Button } from './ui/primitives'
import { errorMessage } from '../lib/api'
import { useDevnetFaucet } from '../state/queries'
import { color, space, type } from '../theme/tokens'

/** "Get 0.15 devnet SOL" for wallets that are nearly empty. Devnet only, rate-limited by the server. */
export function FaucetButton({ style }: { style?: object }) {
  const f = useDevnetFaucet()
  return (
    <View style={style}>
      {f.data ? (
        <Text
          style={[type.small, { color: color.up }]}
          onPress={() => void Linking.openURL(f.data.explorerUrl)}
          accessibilityRole="link"
        >
          Sent 0.15 devnet SOL · view on Explorer
        </Text>
      ) : (
        <Button label="Get 0.15 devnet SOL" variant="outline" loading={f.isPending} onPress={() => f.mutate()} />
      )}
      {f.isError ? (
        <Text style={[type.small, { marginTop: space.xs }]}>
          {errorMessage(f.error)}{' '}
          {/faucet\.solana\.com/.test(errorMessage(f.error)) ? null : (
            <Text
              style={{ textDecorationLine: 'underline' }}
              onPress={() => void Linking.openURL('https://faucet.solana.com')}
            >
              faucet.solana.com
            </Text>
          )}
        </Text>
      ) : null}
    </View>
  )
}

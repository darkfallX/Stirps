import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { truncateAddress } from '../lib/format'
import { color, layout, space, type } from '../theme/tokens'

/** Label, truncated address, and two quiet actions: Copy and Explorer. */
export function AddressRow({ label, address, explorerUrl }: { label: string; address: string; explorerUrl?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <View style={styles.row}>
      <Text style={[type.label, { flex: 1 }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={type.amount}>{truncateAddress(address, 4, 4)}</Text>
      <Pressable
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Copy ${label}`}
        onPress={() =>
          void Clipboard.setStringAsync(address).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }
        style={styles.action}
      >
        <Text style={[type.pill, { color: color.ink }]}>{copied ? 'Copied' : 'Copy'}</Text>
      </Pressable>
      {explorerUrl ? (
        <Pressable
          hitSlop={8}
          accessibilityRole="link"
          accessibilityLabel={`Open ${label} on Solana Explorer`}
          onPress={() => void Linking.openURL(explorerUrl)}
          style={styles.action}
        >
          <Text style={[type.pill, { color: color.ink }]}>Explorer</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: layout.minTouch - 8 },
  action: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: color.line },
})

import { StyleSheet, Text, View } from 'react-native'
import { color, radius, type } from '../theme/tokens'

/** The product in one line, white on ink. Shared by Launches and the Sniper Board. */
export function StirpsStrip() {
  return (
    <View
      style={styles.strip}
      accessible
      accessibilityLabel="Stirps on Seeker: zero speed edge, one fixed price, equal split"
    >
      <Text style={[type.pill, { color: color.onInk }]}>Stirps on Seeker</Text>
      <Text style={[type.body, { color: color.onInk, marginTop: 2 }]}>
        0% speed edge · one fixed price · equal split
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  strip: { backgroundColor: color.ink, borderRadius: radius.tile, padding: 14 },
})

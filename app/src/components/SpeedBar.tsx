import { StyleSheet, Text, View } from 'react-native'
import type { SniperReceipt } from '../lib/api'
import { speedBarCaption, speedBarSegments } from '../lib/sniper-view'
import { color, space, type } from '../theme/tokens'

/**
 * The first minute of a launch's buy volume, left to right: bought in the
 * launch block (ink), the rest of the first 2 seconds (grey), the rest of the
 * minute (wash). Widths come from `speedBarSegments` and always sum to 100.
 */
export function SpeedBar({ receipt, caption = true }: { receipt: SniperReceipt; caption?: boolean }) {
  const s = speedBarSegments(receipt)
  const text = speedBarCaption(receipt)
  if (!s.known) {
    return (
      <View>
        <View style={[styles.track, { backgroundColor: color.bgWash }]} />
        <Text style={[type.small, { marginTop: space.xs }]}>First trade not reached yet</Text>
      </View>
    )
  }
  return (
    <View accessible accessibilityLabel={text ?? 'First minute of buying'}>
      <View style={styles.track}>
        <View style={{ width: `${s.launchBlockPct}%`, backgroundColor: color.ink }} />
        <View style={{ width: `${s.first2sAdditionalPct}%`, backgroundColor: color.grey }} />
        <View style={{ width: `${s.restOfMinutePct}%`, backgroundColor: color.line }} />
      </View>
      {caption && text ? <Text style={[type.mono, { fontSize: 12, marginTop: space.xs }]}>{text}</Text> : null}
    </View>
  )
}

export function SpeedBarLegend() {
  const item = (c: string, label: string) => (
    <View style={styles.legendItem}>
      <View style={[styles.swatch, { backgroundColor: c }]} />
      <Text style={type.small}>{label}</Text>
    </View>
  )
  return (
    <View style={styles.legend}>
      {item(color.ink, 'Launch block')}
      {item(color.grey, 'Rest of first 2 s')}
      {item(color.line, 'Rest of first minute')}
    </View>
  )
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: color.line },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3, borderWidth: 1, borderColor: color.line },
})

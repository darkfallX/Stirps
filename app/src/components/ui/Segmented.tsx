import { Pressable, StyleSheet, Text, View } from 'react-native'
import { color, radius, space, type } from '../../theme/tokens'

/** Two-to-four option switch with tabular counts. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: T; label: string; count?: number }[]
  value: T
  onChange: (key: T) => void
}) {
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.key === value
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.seg, on && styles.segOn]}
          >
            <Text style={[type.body, { color: on ? color.ink : color.grey }]}>{o.label}</Text>
            {o.count !== undefined ? <Text style={[type.pill, { color: on ? color.ink : color.grey2 }]}>{o.count}</Text> : null}
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', backgroundColor: color.bgWash, borderRadius: radius.button, padding: 4, borderWidth: 1, borderColor: color.line },
  seg: { flex: 1, minHeight: 44, borderRadius: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  segOn: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
})

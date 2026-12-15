import { Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native'
import { color, layout, radius, space, type } from '../../theme/tokens'

/** Labelled input with an optional hint and an inline error (error wins). */
export function TextField({
  label,
  value,
  onChangeText,
  hint,
  error,
  suffix,
  ...rest
}: {
  label: string
  value: string
  onChangeText: (t: string) => void
  hint?: string | null
  error?: string | null
  suffix?: string
} & Omit<TextInputProps, 'value' | 'onChangeText' | 'style'>) {
  return (
    <View style={{ marginTop: space.md }}>
      <Text style={type.label}>{label}</Text>
      <View style={[styles.box, error ? { borderColor: color.error } : null]}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholderTextColor={color.grey2}
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint ?? undefined}
          {...rest}
        />
        {suffix ? <Text style={[type.mono, { color: color.grey }]}>{suffix}</Text> : null}
      </View>
      {error ? (
        <Text style={[type.small, { color: color.error, marginTop: space.xs }]}>{error}</Text>
      ) : hint ? (
        <Text style={[type.small, { marginTop: space.xs }]}>{hint}</Text>
      ) : null}
    </View>
  )
}

/** One-choice chip row. */
export function Chips<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { key: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <View style={{ marginTop: space.md }}>
      <Text style={type.label}>{label}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const on = o.key === value
          return (
            <Pressable
              key={String(o.key)}
              onPress={() => onChange(o.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[type.body, { color: on ? color.onInk : color.ink }]}>{o.label}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    marginTop: space.xs,
    minHeight: layout.minTouch,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.button,
    paddingHorizontal: space.md,
    backgroundColor: color.surface,
    gap: space.sm,
  },
  input: {
    flex: 1,
    minHeight: layout.minTouch,
    fontFamily: 'JetBrainsMono_500Medium',
    fontSize: 15,
    color: color.ink,
    fontVariant: ['tabular-nums'],
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  chipOn: { backgroundColor: color.ink, borderColor: color.ink },
})

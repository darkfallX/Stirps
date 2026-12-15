import { useEffect, useState } from 'react'
import { Animated, Easing, type StyleProp, StyleSheet, Text, type TextStyle, View } from 'react-native'
import { digitOffset, digitSlots } from '../../lib/rolling'
import { useReducedMotion } from '../../theme/motion'
import { motion } from '../../theme/tokens'

const EASE = Easing.bezier(0.2, 0.7, 0.2, 1)
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

/**
 * Tabular number whose digits roll to their new value (a clipped 0 to 9
 * column per digit, translateY on the native driver). Under reduced motion
 * it is a plain Text, updated instantly. The first render never animates.
 */
export function RollingDigits({
  value,
  style,
  lineHeight,
}: {
  value: string
  style: StyleProp<TextStyle>
  lineHeight: number
}) {
  const reduced = useReducedMotion()
  if (reduced) return <Text style={style}>{value}</Text>
  return (
    <View style={styles.row} accessible accessibilityLabel={value}>
      {digitSlots(value).map((s) =>
        s.kind === 'digit' ? (
          <DigitColumn key={s.key} digit={s.digit} style={style} lineHeight={lineHeight} />
        ) : (
          <Text key={s.key} style={[style, { height: lineHeight }]} importantForAccessibility="no">
            {s.char}
          </Text>
        ),
      )}
    </View>
  )
}

function DigitColumn({ digit, style, lineHeight }: { digit: number; style: StyleProp<TextStyle>; lineHeight: number }) {
  const [y] = useState(() => new Animated.Value(digitOffset(digit, lineHeight)))
  useEffect(() => {
    const a = Animated.timing(y, {
      toValue: digitOffset(digit, lineHeight),
      duration: motion.roll,
      easing: EASE,
      useNativeDriver: true,
    })
    a.start()
    return () => a.stop()
  }, [digit, lineHeight, y])
  return (
    <View style={{ height: lineHeight, overflow: 'hidden' }} importantForAccessibility="no-hide-descendants">
      <Animated.View style={{ transform: [{ translateY: y }] }}>
        {DIGITS.map((d) => (
          <Text key={d} style={[style, { height: lineHeight }]}>
            {d}
          </Text>
        ))}
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end' },
})

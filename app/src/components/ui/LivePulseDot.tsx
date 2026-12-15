import { useEffect, useState } from 'react'
import { Animated, Easing, StyleSheet, View } from 'react-native'
import { useReducedMotion } from '../../theme/motion'
import { color } from '../../theme/tokens'

const SIZE = 7

/**
 * A 7px dot with a soft halo that grows and fades (1 to 2.4, 0.45 to 0) every
 * ~1.8 s, on the native driver. Only where data is genuinely live. A plain
 * static dot under reduced motion.
 */
export function LivePulseDot({ tone = 'up' }: { tone?: 'up' | 'ink' }) {
  const reduced = useReducedMotion()
  const c = tone === 'ink' ? color.ink : color.up
  const [t] = useState(() => new Animated.Value(0))
  useEffect(() => {
    if (reduced) return
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.delay(400),
        Animated.timing(t, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [reduced, t])
  return (
    <View style={styles.box} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {reduced ? null : (
        <Animated.View
          style={[
            styles.dot,
            styles.halo,
            {
              backgroundColor: c,
              opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
              transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 2.4] }) }],
            },
          ]}
        />
      )}
      <View style={[styles.dot, { backgroundColor: c }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { width: SIZE * 2.4, height: SIZE * 2.4, alignItems: 'center', justifyContent: 'center' },
  dot: { width: SIZE, height: SIZE, borderRadius: SIZE / 2 },
  halo: { position: 'absolute' },
})

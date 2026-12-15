import { type ReactNode, useState } from 'react'
import { Animated, Pressable, type PressableProps } from 'react-native'
import { useReducedMotion } from '../../theme/motion'
import { motion } from '../../theme/tokens'

/** Tappable card wrapper: a tiny 0.985 press scale on the native driver, none under reduced motion. */
export function PressableScale({
  children,
  ...props
}: Omit<PressableProps, 'children' | 'style'> & { children: ReactNode }) {
  const reduced = useReducedMotion()
  const [s] = useState(() => new Animated.Value(1))
  const to = (v: number) => {
    if (reduced) return
    Animated.timing(s, { toValue: v, duration: motion.press, useNativeDriver: true }).start()
  }
  return (
    <Pressable
      {...props}
      onPressIn={(e) => {
        to(0.985)
        props.onPressIn?.(e)
      }}
      onPressOut={(e) => {
        to(1)
        props.onPressOut?.(e)
      }}
    >
      <Animated.View style={{ transform: [{ scale: s }] }}>{children}</Animated.View>
    </Pressable>
  )
}

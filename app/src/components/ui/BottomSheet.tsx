import { type ReactNode, useEffect, useState } from 'react'
import { Animated, Easing, Modal, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useReducedMotion } from '../../theme/motion'
import { color, motion, radius, space } from '../../theme/tokens'

/** White sheet, 28px top radius, 40x5 grabber, dimmed backdrop that closes it. */
export function BottomSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const [y] = useState(() => new Animated.Value(1))
  useEffect(() => {
    if (!visible) return
    y.setValue(1)
    Animated.timing(y, { toValue: 0, duration: reduced ? 1 : motion.slow, easing: Easing.bezier(0.2, 0.7, 0.2, 1), useNativeDriver: true }).start()
  }, [visible, reduced, y])

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <Animated.View
        style={[
          styles.sheet,
          { paddingBottom: insets.bottom + space.lg, transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [0, 600] }) }] },
        ]}
      >
        <View style={styles.grabber} />
        {children}
      </Animated.View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: color.backdrop },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: 20,
    paddingTop: space.sm,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: color.line, marginBottom: space.lg },
})

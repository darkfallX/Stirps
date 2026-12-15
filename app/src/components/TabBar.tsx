import type { BottomTabBarProps } from 'expo-router/js-tabs'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, radius, shadow, space, type } from '../theme/tokens'

// Line icons drawn with views: no icon font, no emoji. 20px box, 2px strokes.
function Icon({ name, active }: { name: string; active: boolean }) {
  const c = active ? color.ink : '#7d7882'
  const box = { width: 20, height: 20, alignItems: 'center' as const, justifyContent: 'center' as const }
  switch (name) {
    case 'index': // Launches: three stacked bars
      return (
        <View style={[box, { gap: 3 }]}>
          {[16, 12, 16].map((w, i) => (
            <View key={i} style={{ width: w, height: 2, borderRadius: 1, backgroundColor: c }} />
          ))}
        </View>
      )
    case 'sniper': // Sniper Board: ring with centre dot
      return (
        <View style={box}>
          <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: c, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: c }} />
          </View>
        </View>
      )
    case 'create': // Create: plus in a rounded square
      return (
        <View style={box}>
          <View style={{ width: 16, height: 16, borderRadius: 5, borderWidth: 2, borderColor: c, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ position: 'absolute', width: 8, height: 2, backgroundColor: c }} />
            <View style={{ position: 'absolute', width: 2, height: 8, backgroundColor: c }} />
          </View>
        </View>
      )
    default: // Profile: head and shoulders
      return (
        <View style={[box, { justifyContent: 'flex-end' }]}>
          <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 2, borderColor: c, marginBottom: 1 }} />
          <View style={{ width: 14, height: 6, borderTopLeftRadius: 7, borderTopRightRadius: 7, borderWidth: 2, borderBottomWidth: 0, borderColor: c }} />
        </View>
      )
  }
}

/** Floating white bar, 20px radius, hairline, soft shadow. */
export function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.wrap, { bottom: Math.max(insets.bottom, space.sm) + space.sm }]} pointerEvents="box-none">
      <View style={styles.bar} accessibilityRole="tablist">
        {state.routes.map((route, i) => {
          const focused = state.index === i
          const opts = descriptors[route.key]?.options
          const label = typeof opts?.title === 'string' ? opts.title : route.name
          const onPress = () => {
            // Same contract as expo-router's built-in tab bar.
            const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
            if (!focused && !e.defaultPrevented) navigateToTab(route.key)
          }
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
              style={[styles.tab, focused && styles.tabActive]}
            >
              <Icon name={route.name} active={focused} />
              <Text style={[type.tab, { color: focused ? color.ink : '#7d7882', fontFamily: focused ? 'Inter_700Bold' : 'Inter_600SemiBold' }]}>{label}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12 },
  bar: {
    flexDirection: 'row',
    backgroundColor: color.surface,
    borderRadius: radius.tabBar,
    borderWidth: 1,
    borderColor: color.line,
    padding: 6,
    ...shadow.float,
  },
  tab: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: 14 },
  tabActive: { backgroundColor: color.bgWash },
})

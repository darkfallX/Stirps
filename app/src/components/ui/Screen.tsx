import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { KeyboardAvoidingView, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '../../state/session'
import { LivePulseDot } from './LivePulseDot'
import { color, layout, radius, space, type } from '../../theme/tokens'

/** Quiet grey chip shown in headers while a devnet Judge pass is active. */
export function JudgePassBanner() {
  return (
    <View style={styles.banner} accessibilityLabel="Judge pass, devnet">
      <Text style={[type.pill, { color: color.grey }]}>Judge pass · devnet</Text>
    </View>
  )
}

/** Light wash, safe area, optional scroll and pull-to-refresh, room for the floating tab bar. */
export function Screen({
  title,
  kicker,
  kickerLive = false,
  right,
  children,
  refreshing,
  onRefresh,
  scroll = true,
  topInset = true,
  showJudgeChip = true,
}: {
  title: string
  kicker?: string
  /** A live dot beside the kicker, only where the data is genuinely live. */
  kickerLive?: boolean
  right?: ReactNode
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  scroll?: boolean
  /** False under a stack header, which already covers the status bar. */
  topInset?: boolean
  /** Set false on screens that already display the mode chip or full disclaimer. */
  showJudgeChip?: boolean
}) {
  const { mode } = useSession()
  const [pulling, setPulling] = useState(false)
  useEffect(() => {
    if (!pulling || refreshing) return
    const t = setTimeout(() => setPulling(false), 300)
    return () => clearTimeout(t)
  }, [pulling, refreshing])
  const handleRefresh = useCallback(() => {
    if (!onRefresh) return
    setPulling(true)
    onRefresh()
  }, [onRefresh])
  const head = (
    <View style={styles.head}>
      <View style={{ flex: 1 }}>
        {kicker || (mode === 'judge' && showJudgeChip) ? (
          <View style={styles.kickerRow}>
            {kickerLive ? <LivePulseDot /> : null}
            {kicker ? <Text style={type.kicker}>{kicker}</Text> : null}
            {mode === 'judge' && showJudgeChip ? <JudgePassBanner /> : null}
          </View>
        ) : null}
        <Text style={[type.title, { fontSize: 22, lineHeight: 28 }]} accessibilityRole="header">
          {title}
        </Text>
      </View>
      {right}
    </View>
  )
  const body = (
    <>
      {head}
      <View style={styles.stack}>{children}</View>
    </>
  )
  return (
    <SafeAreaView style={styles.root} edges={topInset ? ['top', 'left', 'right'] : ['left', 'right']}>
      <View style={styles.wash} pointerEvents="none" />
      {/* Edge-to-edge Android no longer resizes the window for the keyboard, so pad here and keep focused inputs visible. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {scroll ? (
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
            refreshControl={
              onRefresh ? (
                <RefreshControl
                  refreshing={pulling}
                  onRefresh={handleRefresh}
                  tintColor={color.ink}
                  colors={[color.ink]}
                />
              ) : undefined
            }
          >
            {body}
          </ScrollView>
        ) : (
          <View style={styles.content}>{body}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.surfaceSubtle },
  wash: { position: 'absolute', top: 0, left: 0, right: 0, height: 260, backgroundColor: color.bgWash },
  content: { paddingHorizontal: layout.screenPadding, paddingTop: space.md, paddingBottom: 120 },
  head: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: space.lg, gap: space.md },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: -4, flexWrap: 'wrap' },
  stack: { gap: layout.blockGap },
  banner: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
  },
})

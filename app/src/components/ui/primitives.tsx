import { type ReactNode, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native'
import { splitDecimal } from '../../lib/format'
import { RollingDigits } from './RollingDigits'
import { useReducedMotion } from '../../theme/motion'
import { color, layout, motion, radius, shadow, space, type } from '../../theme/tokens'

// ------------------------------------------------------------------ Card

export function Card({
  children,
  style,
  title,
  right,
  accessibilityRole,
}: {
  children?: ReactNode
  style?: StyleProp<ViewStyle>
  title?: string
  right?: ReactNode
  accessibilityRole?: 'alert' | 'summary'
}) {
  return (
    <View style={[styles.card, style]} accessibilityRole={accessibilityRole}>
      {title || right ? (
        <View style={styles.cardHead}>
          {title ? <Text style={type.cardTitle}>{title}</Text> : <View />}
          {right}
        </View>
      ) : null}
      {children}
    </View>
  )
}

// ------------------------------------------------------------------ Button

export type ButtonVariant = 'primary' | 'outline' | 'ghost'

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  style,
  accessibilityHint,
}: {
  label: string
  onPress?: () => void
  variant?: ButtonVariant
  loading?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  accessibilityHint?: string
}) {
  const reduced = useReducedMotion()
  const [scale] = useState(() => new Animated.Value(1))
  const press = (to: number) => {
    if (reduced) return
    Animated.timing(scale, {
      toValue: to,
      duration: motion.press,
      easing: Easing.bezier(0.2, 0.7, 0.2, 1),
      useNativeDriver: true,
    }).start()
  }
  const inactive = disabled || loading
  const fg = variant === 'primary' ? color.onInk : color.ink
  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: inactive, busy: loading }}
        disabled={inactive}
        onPress={onPress}
        onPressIn={() => press(0.97)}
        onPressOut={() => press(1)}
        style={[
          styles.button,
          variant === 'primary' && styles.buttonPrimary,
          variant === 'outline' && styles.buttonOutline,
          variant === 'ghost' && styles.buttonGhost,
          inactive && styles.buttonDisabled,
        ]}
      >
        {loading ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>}
      </Pressable>
    </Animated.View>
  )
}

// ------------------------------------------------------------------ Pill

export type PillTone = 'ink' | 'neutral' | 'up' | 'warn' | 'error'

const PILL: Record<PillTone, { bg: string; fg: string; border?: string }> = {
  ink: { bg: color.ink, fg: color.onInk },
  neutral: { bg: color.surface, fg: color.grey, border: color.line },
  up: { bg: color.upBg, fg: color.up },
  warn: { bg: color.warnBg, fg: color.warn },
  error: { bg: color.errorBg, fg: color.error },
}

export function Pill({
  label,
  tone = 'neutral',
  style,
}: {
  label: string
  tone?: PillTone
  style?: StyleProp<ViewStyle>
}) {
  const t = PILL[tone]
  return (
    <View style={[styles.pill, { backgroundColor: t.bg, borderColor: t.border ?? t.bg }, style]}>
      <Text style={[type.pill, { color: t.fg }]}>{label}</Text>
    </View>
  )
}

// ------------------------------------------------------------------ MonoValue

/**
 * Large tabular hero number with a muted decimal part (`$38,288` + `.05`).
 * Digits roll to new values (RollingDigits); instant under reduced motion.
 */
export function MonoValue({
  value,
  label,
  style,
  size = 'hero',
}: {
  value: string
  label?: string
  style?: StyleProp<ViewStyle>
  size?: 'hero' | 'large'
}) {
  const { whole, fraction } = splitDecimal(value)
  const big: TextStyle = size === 'hero' ? type.hero : type.amountLarge
  const small: TextStyle = size === 'hero' ? type.heroFraction : { ...type.amountLarge, color: color.grey2 }
  return (
    <View style={style} accessible accessibilityLabel={label ? `${label}: ${value}` : value}>
      {label ? <Text style={[type.label, { marginBottom: space.xs }]}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end' }} importantForAccessibility="no-hide-descendants">
        <RollingDigits value={whole} style={big} lineHeight={big.lineHeight as number} />
        {fraction ? (
          <View style={{ paddingBottom: size === 'hero' ? 4 : 0 }}>
            <RollingDigits value={fraction} style={small} lineHeight={small.lineHeight as number} />
          </View>
        ) : null}
      </View>
    </View>
  )
}

// ------------------------------------------------------------------ Skeleton

/** Exact-shape placeholder with one slow, soft shimmer (still under reduced motion). */
export function Skeleton({
  width,
  height,
  radius: r = 8,
  style,
}: {
  width: number | `${number}%`
  height: number
  radius?: number
  style?: StyleProp<ViewStyle>
}) {
  const reduced = useReducedMotion()
  const [pulse] = useState(() => new Animated.Value(0.55))
  useEffect(() => {
    if (reduced) return
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, {
          toValue: 0.55,
          duration: 800,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [pulse, reduced])
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: r, backgroundColor: color.bgWash, opacity: reduced ? 0.8 : pulse }, style]}
    />
  )
}

// ------------------------------------------------------------------ EmptyState / ErrorCard

export function EmptyState({
  title,
  line,
  actionLabel,
  onAction,
}: {
  title: string
  line: string
  actionLabel?: string
  onAction?: () => void
}) {
  return (
    <Card>
      <Text style={type.body}>{title}</Text>
      <Text style={[type.label, { marginTop: space.xs }]}>{line}</Text>
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} style={{ marginTop: space.md }} />
      ) : null}
    </Card>
  )
}

export function ErrorCard({
  title,
  message,
  onRetry,
  retryLabel = 'Try again',
}: {
  title: string
  message: string
  onRetry?: () => void
  retryLabel?: string
}) {
  return (
    <Card accessibilityRole="alert">
      <View style={styles.errorRow}>
        <View style={styles.errorDot} />
        <Text style={[type.body, { color: color.error, flex: 1 }]}>{title}</Text>
      </View>
      <Text style={[type.label, { marginTop: space.xs }]}>{message}</Text>
      {onRetry ? (
        <Button label={retryLabel} variant="outline" onPress={onRetry} style={{ marginTop: space.md }} />
      ) : null}
    </Card>
  )
}

// ------------------------------------------------------------------ Row helpers

export function KeyValue({ k, v, mono = true }: { k: string; v: string; mono?: boolean }) {
  return (
    <View style={styles.kv}>
      <Text style={type.label}>{k}</Text>
      <Text style={[mono ? type.amount : type.body, styles.kvValue]} numberOfLines={1} ellipsizeMode="middle">
        {v}
      </Text>
    </View>
  )
}

export function Divider() {
  return <View style={styles.divider} />
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: layout.cardPadding,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm },
  button: {
    minHeight: layout.minTouch,
    borderRadius: radius.button,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimary: { backgroundColor: color.ink, ...shadow.ink },
  buttonOutline: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  buttonGhost: { backgroundColor: 'transparent' },
  buttonDisabled: { opacity: 0.45, shadowOpacity: 0, elevation: 0 },
  buttonText: { fontFamily: type.body.fontFamily, fontSize: 15, lineHeight: 20 },
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: space.sm,
    paddingVertical: 3,
  },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  errorDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.error },
  kv: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.sm,
    gap: space.md,
  },
  kvValue: { flexShrink: 1, textAlign: 'right' },
  divider: { height: 1, backgroundColor: color.lineSoft, marginVertical: space.xs },
})

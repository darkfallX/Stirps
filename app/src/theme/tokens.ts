// Stirps design tokens: monochrome Piike.
// Ink is the only action colour; green, amber and red are used for state only.
import type { TextStyle } from 'react-native'

export const color = {
  // Surfaces
  bgWash: '#f6f7f6',
  surface: '#ffffff',
  surfaceSubtle: '#f9fafa',
  // Ink and greys
  ink: '#171317',
  grey: '#6e6a72',
  grey2: '#9a96a0',
  line: '#e5ece9',
  lineSoft: '#eef2f0',
  onInk: '#ffffff',
  // State only
  up: '#178a5c',
  upBg: '#ebf7f1',
  warn: '#b45309',
  warnBg: '#fdf1dc',
  error: '#b42318',
  errorBg: '#fdecea',
  backdrop: 'rgba(23,19,23,0.32)',
} as const

export const radius = { pill: 8, button: 14, tile: 16, card: 18, tabBar: 20, sheet: 28, full: 999 } as const

/** 4px base. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 14, lg: 16, xl: 24, xxl: 32 } as const

export const font = {
  sans: 'Inter_400Regular',
  sansMedium: 'Inter_500Medium',
  sansSemibold: 'Inter_600SemiBold',
  sansBold: 'Inter_700Bold',
  sansHeavy: 'Inter_800ExtraBold',
  mono: 'JetBrainsMono_500Medium',
  monoBold: 'JetBrainsMono_700Bold',
  monoHeavy: 'JetBrainsMono_800ExtraBold',
} as const

/** Numbers never shift width as they change. */
const tabular: TextStyle = { fontVariant: ['tabular-nums'] }

/** Type scale (Piike app scale). Every numeric style is tabular. */
export const type = {
  hero: { fontFamily: font.sansHeavy, fontSize: 36, lineHeight: 40, letterSpacing: -1.4, color: color.ink, ...tabular },
  heroFraction: { fontFamily: font.sansBold, fontSize: 20, lineHeight: 24, color: color.grey2, ...tabular },
  title: { fontFamily: font.sansBold, fontSize: 17, lineHeight: 22, letterSpacing: -0.34, color: color.ink },
  cardTitle: { fontFamily: font.sansBold, fontSize: 15, lineHeight: 20, color: color.ink },
  body: { fontFamily: font.sansSemibold, fontSize: 14, lineHeight: 20, color: color.ink },
  bodyRegular: { fontFamily: font.sans, fontSize: 14, lineHeight: 20, color: color.ink },
  label: { fontFamily: font.sansMedium, fontSize: 13, lineHeight: 18, color: color.grey },
  small: { fontFamily: font.sansMedium, fontSize: 12, lineHeight: 16, color: color.grey },
  amount: { fontFamily: font.monoBold, fontSize: 14, lineHeight: 20, letterSpacing: -0.28, color: color.ink, ...tabular },
  amountLarge: { fontFamily: font.monoHeavy, fontSize: 22, lineHeight: 28, letterSpacing: -0.4, color: color.ink, ...tabular },
  mono: { fontFamily: font.mono, fontSize: 13, lineHeight: 18, color: color.ink, ...tabular },
  pill: { fontFamily: font.monoBold, fontSize: 11, lineHeight: 14, letterSpacing: 0.66, textTransform: 'uppercase', ...tabular },
  kicker: { fontFamily: font.monoBold, fontSize: 12, lineHeight: 16, letterSpacing: 1.68, textTransform: 'uppercase', color: color.grey },
  tab: { fontFamily: font.sansSemibold, fontSize: 11, lineHeight: 14 },
} satisfies Record<string, TextStyle>

/** Calm motion (ms). Honour reduced motion with `useReducedMotion`. */
export const motion = { press: 120, quick: 200, base: 320, slow: 560, roll: 700 } as const

export const shadow = {
  /** Under ink objects only. */
  ink: { shadowColor: '#171317', shadowOpacity: 0.28, shadowRadius: 10, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  /** Floating tab bar. */
  float: { shadowColor: '#171317', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
} as const

export const layout = { screenPadding: 16, blockGap: 14, tileGap: 8, cardPadding: 14, minTouch: 48 } as const

import { type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Skeleton } from './ui/primitives'
import { color, radius, type } from '../theme/tokens'

/** One of three across: label, big tabular value, optional sub line. */
export function StatTile({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <View
      style={styles.tile}
      accessible
      accessibilityLabel={`${label}: ${value}${typeof sub === 'string' ? `, ${sub}` : ''}`}
    >
      <Text style={type.small} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[type.amountLarge, { fontSize: 18, lineHeight: 24 }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {sub ? (
        typeof sub === 'string' ? (
          <Text style={[type.small, { fontSize: 11 }]} numberOfLines={2}>
            {sub}
          </Text>
        ) : (
          sub
        )
      ) : null}
    </View>
  )
}

export function StatTiles({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>
}

export function StatTilesSkeleton() {
  return (
    <View style={styles.row}>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} width={'31%'} height={78} radius={radius.tile} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, justifyContent: 'space-between' },
  tile: {
    flex: 1,
    backgroundColor: color.surface,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.line,
    padding: 12,
    gap: 2,
  },
})

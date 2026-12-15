import { useState } from 'react'
import { View } from 'react-native'
import { sparkGeometry } from '../lib/sniper-view'
import { color } from '../theme/tokens'

const HEIGHT = 58
const STROKE = 2
const DOT = 7

/**
 * Full-bleed line chart drawn with plain Views: each segment is a thin bar
 * rotated about its centre (geometry in `sparkGeometry`, unit-tested), so no
 * SVG library or native rebuild is needed. The end dot sits on the last point.
 */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const [width, setWidth] = useState(0)
  const g = sparkGeometry(values, width, HEIGHT, DOT / 2 + 1)
  return (
    <View
      style={{ height: HEIGHT, width: '100%' }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    >
      {g.segments.map((s, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: s.x - s.length / 2,
            top: s.y - STROKE / 2,
            width: s.length + 0.5,
            height: STROKE,
            borderRadius: STROKE / 2,
            backgroundColor: color.ink,
            transform: [{ rotate: `${s.angleDeg}deg` }],
          }}
        />
      ))}
      {g.end ? (
        <View
          style={{
            position: 'absolute',
            left: g.end.x - DOT / 2,
            top: g.end.y - DOT / 2,
            width: DOT,
            height: DOT,
            borderRadius: DOT / 2,
            backgroundColor: color.ink,
            borderWidth: 1.5,
            borderColor: color.surface,
          }}
        />
      ) : null}
    </View>
  )
}

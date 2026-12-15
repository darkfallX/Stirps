// JS side of the Stirps widget module. Optional: on web, iOS, Expo Go or a
// build without the module, every call is a safe no-op.
import { requireOptionalNativeModule } from 'expo'

interface StirpsWidgetNative {
  updateWidget(json: string): boolean
  placedWidgetCount(): number
}

const native = requireOptionalNativeModule<StirpsWidgetNative>('StirpsWidget')

export const isWidgetAvailable = native !== null

/** Stores the payload and redraws every placed widget. False when unavailable. */
export function updateWidget(json: string): boolean {
  try {
    return native?.updateWidget(json) ?? false
  } catch {
    return false
  }
}

export function placedWidgetCount(): number {
  try {
    return native?.placedWidgetCount() ?? 0
  } catch {
    return 0
  }
}

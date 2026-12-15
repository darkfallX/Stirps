// Keeps the Android home-screen widget in step with the launches the app has
// just read. A no-op wherever the native module is missing (web, iOS, Expo Go).
import { useEffect } from 'react'
import { isWidgetAvailable, updateWidget } from '../../modules/stirps-widget'
import { pickWidgetLaunch, type WidgetLaunch } from './widget-data'

export { isWidgetAvailable }

/** Writes the featured launch to the widget. Returns false when there is no widget module. */
export function syncWidget(launches: readonly WidgetLaunch[], nowSec: bigint): boolean {
  if (!isWidgetAvailable) return false
  return updateWidget(JSON.stringify(pickWidgetLaunch(launches, nowSec)))
}

/** Re-syncs whenever a fresh launch list arrives (React Query refetches every 20 s while open). */
export function useWidgetSync(launches: readonly WidgetLaunch[] | undefined, dataUpdatedAt: number) {
  useEffect(() => {
    if (!launches) return
    syncWidget(launches, BigInt(Math.floor(Date.now() / 1000)))
  }, [launches, dataUpdatedAt])
}

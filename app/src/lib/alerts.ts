// Which local reminders a launch gets, and when. Pure (tested with Node);
// lib/notifications.ts schedules them with expo-notifications.
import type { Launch } from '../solana/stirps.ts'

export type AlertKind = 'window_open' | 'window_close'

export interface LaunchAlert {
  /** Stable per launch and kind, so rescheduling replaces rather than duplicates. */
  key: string
  kind: AlertKind
  atSec: number
  title: string
  body: string
  /** Deep link the notification opens. */
  url: string
}

/** Never schedules anything at or before `nowSec`. A launch already past both moments gets none. */
export function alertsFor(
  address: string,
  launch: Pick<Launch, 'state' | 'windowStart' | 'windowEnd'>,
  name: string,
  nowSec: bigint,
): LaunchAlert[] {
  if (launch.state !== 'Live') return []
  const url = `stirps://launch/${address}`
  const out: LaunchAlert[] = []
  if (launch.windowStart > nowSec) {
    out.push({
      key: `${address}:window_open`,
      kind: 'window_open',
      atSec: Number(launch.windowStart),
      title: `${name} is open`,
      body: 'The commit window is open. One fixed price for every phone, however early or late in the window.',
      url,
    })
  }
  if (launch.windowEnd > nowSec) {
    out.push({
      key: `${address}:window_close`,
      kind: 'window_close',
      atSec: Number(launch.windowEnd),
      title: `${name}: the window has closed`,
      body: 'See your equal share, then claim your coins or SOL back.',
      url,
    })
  }
  return out
}

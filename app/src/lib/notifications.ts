// Local launch reminders (expo-notifications) and optional remote push registration.
//
// The OS's own list of scheduled notifications is the source of truth for
// "Reminder set": it survives restarts, and a reminder that already fired
// drops out of it by itself (a stored copy would keep claiming it is set).
// Every reminder carries its launch address in `data`, so cancelling and
// counting never depend on IDs saved elsewhere.
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import { Platform } from 'react-native'
import type { Launch } from '../solana/stirps'
import { alertsFor } from './alerts'
import type { StirpsApi } from './api'

export const CHANNEL_ID = 'stirps-launches'

export type PermissionState = 'granted' | 'denied' | 'undetermined'

// Show reminders even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

let channelReady: Promise<void> | null = null
function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve()
  channelReady ??= Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Launch reminders',
    description: 'When a launch window opens and closes',
    importance: AndroidImportance.HIGH,
    lightColor: '#171317',
  }).then(() => undefined)
  return channelReady
}

export async function getPermission(): Promise<PermissionState> {
  const p = await Notifications.getPermissionsAsync()
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied'
}

/** Asks once (Android 13+ shows the system prompt); afterwards only Settings can change it. */
export async function requestPermission(): Promise<PermissionState> {
  await ensureChannel()
  const current = await Notifications.getPermissionsAsync()
  if (current.granted) return 'granted'
  if (!current.canAskAgain) return 'denied'
  const next = await Notifications.requestPermissionsAsync()
  return next.granted ? 'granted' : next.canAskAgain ? 'undetermined' : 'denied'
}

/** Pending reminders, grouped by launch address. */
export async function scheduledByLaunch(): Promise<Record<string, string[]>> {
  const all = await Notifications.getAllScheduledNotificationsAsync()
  const out: Record<string, string[]> = {}
  for (const n of all) {
    const launch = (n.content.data as { launch?: unknown } | null)?.launch
    if (typeof launch === 'string') (out[launch] ??= []).push(n.identifier)
  }
  return out
}

export async function cancelReminders(address: string): Promise<void> {
  const ids = (await scheduledByLaunch())[address] ?? []
  await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)))
}

export type ScheduleResult = { ok: true; count: number } | { ok: false; reason: 'permission' | 'nothing_ahead' }

/** Replaces this launch's reminders with one at window open (if ahead) and one at window close. */
export async function scheduleReminders(
  address: string,
  launch: Pick<Launch, 'state' | 'windowStart' | 'windowEnd'>,
  name: string,
): Promise<ScheduleResult> {
  const alerts = alertsFor(address, launch, name, BigInt(Math.floor(Date.now() / 1000)))
  if (alerts.length === 0) return { ok: false, reason: 'nothing_ahead' }
  if ((await requestPermission()) !== 'granted') return { ok: false, reason: 'permission' }
  await cancelReminders(address)
  for (const a of alerts) {
    await Notifications.scheduleNotificationAsync({
      identifier: a.key,
      content: { title: a.title, body: a.body, data: { launch: address, url: a.url, kind: a.kind } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.atSec * 1000, channelId: CHANNEL_ID },
    })
  }
  return { ok: true, count: alerts.length }
}

/** The EAS project id, if this build has one. Local dev APKs usually don't. */
function projectId(): string | null {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
  return fromExtra ?? Constants.easConfig?.projectId ?? null
}

export type PushResult = { registered: true } | { registered: false; reason: string }

/**
 * Registers this device with the Stirps server for remote launch alerts.
 * Needs an EAS project id and Firebase credentials in the build; without
 * them it says so and changes nothing. Local reminders work either way.
 */
export async function registerRemotePush(
  api: StirpsApi,
  wallet: string | null,
  launches: string[],
): Promise<PushResult> {
  const id = projectId()
  if (!id)
    return {
      registered: false,
      reason: 'This build has no Expo project id, so remote alerts are off. Local reminders still work.',
    }
  if ((await getPermission()) !== 'granted') return { registered: false, reason: 'Notifications are off for Stirps.' }
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data
    await api.registerPush({ token, platform: 'android', wallet: wallet ?? undefined, launches })
    return { registered: true }
  } catch (e) {
    return {
      registered: false,
      reason: `Remote alerts unavailable: ${e instanceof Error ? e.message : 'unknown error'}. Local reminders still work.`,
    }
  }
}

/** Opens the launch a tapped reminder points to. Returns the unsubscribe function. */
export function onReminderTapped(open: (url: string) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const url = (r.notification.request.content.data as { url?: unknown } | null)?.url
    if (typeof url === 'string' && url.startsWith('stirps://')) open(url)
  })
  return () => sub.remove()
}

/** The launch link of the reminder that cold-started the app, if any. */
export async function openedFromReminder(): Promise<string | null> {
  const r = await Notifications.getLastNotificationResponseAsync()
  const url = (r?.notification.request.content.data as { url?: unknown } | null | undefined)?.url
  return typeof url === 'string' && url.startsWith('stirps://') ? url : null
}

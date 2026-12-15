import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelReminders,
  getPermission,
  registerRemotePush,
  requestPermission,
  scheduledByLaunch,
  scheduleReminders,
} from '../lib/notifications'
import type { Launch } from '../solana/stirps'
import { useSession } from './session'

/** Permission and pending reminders, re-read from the OS (a fired reminder drops out by itself). */
export function useReminders() {
  return useQuery({
    queryKey: ['reminders'],
    queryFn: async () => {
      const [permission, byLaunch] = await Promise.all([getPermission(), scheduledByLaunch()])
      return { permission, byLaunch, watched: Object.keys(byLaunch).length }
    },
    refetchInterval: 60_000,
    retry: 0,
  })
}

export function useReminderToggle(
  address: string,
  launch: Pick<Launch, 'state' | 'windowStart' | 'windowEnd'>,
  name: string,
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (on: boolean) =>
      on ? scheduleReminders(address, launch, name) : (await cancelReminders(address), { ok: true as const, count: 0 }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reminders'] }),
  })
}

export function useEnableAlerts() {
  const qc = useQueryClient()
  const { api, wallet } = useSession()
  return useMutation({
    mutationFn: async () => {
      const permission = await requestPermission()
      const byLaunch = await scheduledByLaunch()
      const push = permission === 'granted' ? await registerRemotePush(api, wallet, Object.keys(byLaunch)) : null
      return { permission, push }
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reminders'] }),
  })
}

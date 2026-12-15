// Push registrations (Expo) and a sender with an injectable transport.
import { isPubkey } from './base58.ts';
import type { Db } from './db.ts';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/;

export interface Registration {
  token: string;
  platform: 'android' | 'ios';
  wallet: string | null;
  launches: string[];
}

export function validateRegistration(body: unknown): { ok: true; value: Registration } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (typeof b.token !== 'string' || !TOKEN_RE.test(b.token)) return { ok: false, error: 'token must be an Expo push token' };
  if (b.platform !== 'android' && b.platform !== 'ios') return { ok: false, error: 'platform must be android or ios' };
  if (b.wallet !== undefined && b.wallet !== null && !isPubkey(b.wallet)) return { ok: false, error: 'wallet must be a Solana address' };
  const launches = b.launches === undefined ? [] : b.launches;
  if (!Array.isArray(launches) || launches.length > 50 || !launches.every(isPubkey)) {
    return { ok: false, error: 'launches must be up to 50 Solana addresses' };
  }
  return {
    ok: true,
    value: { token: b.token, platform: b.platform, wallet: (b.wallet as string | undefined) ?? null, launches: [...new Set(launches as string[])] },
  };
}

export function upsertRegistration(db: Db, r: Registration, now: number): void {
  db.prepare(
    `INSERT INTO push_subscriptions (token, platform, wallet, launches_json, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET platform = excluded.platform, wallet = excluded.wallet,
       launches_json = excluded.launches_json, updated_at = excluded.updated_at`,
  ).run(r.token, r.platform, r.wallet, JSON.stringify(r.launches), now);
}

/** Counts only; never returns token values. */
export function registrationStatus(db: Db) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS devices,
              SUM(CASE WHEN platform = 'android' THEN 1 ELSE 0 END) AS android,
              SUM(CASE WHEN platform = 'ios' THEN 1 ELSE 0 END) AS ios
       FROM push_subscriptions`,
    )
    .get() as { devices: number; android: number | null; ios: number | null };
  return { devices: Number(row.devices), android: Number(row.android ?? 0), ios: Number(row.ios ?? 0) };
}

/** Tokens subscribed to a launch (all tokens if `launch` is null). */
export function tokensFor(db: Db, launch: string | null): string[] {
  const rows = db.prepare('SELECT token, launches_json FROM push_subscriptions').all() as Array<{ token: string; launches_json: string }>;
  return rows.filter((r) => launch === null || (JSON.parse(r.launches_json) as string[]).includes(launch)).map((r) => r.token);
}

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export type PushTransport = (messages: PushMessage[]) => Promise<{ ok: boolean; status: number }>;

export const expoTransport: PushTransport = async (messages) => {
  const res = await fetch(EXPO_PUSH_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(messages),
  });
  return { ok: res.ok, status: res.status };
};

/** Sends in batches of 100 (Expo's limit). Returns how many were accepted. */
export async function sendPushNotification(
  transport: PushTransport,
  tokens: string[],
  msg: { title: string; body: string; data?: Record<string, unknown> },
): Promise<{ sent: number; failedBatches: number }> {
  let sent = 0;
  let failedBatches = 0;
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100).map((to) => ({ to, ...msg }));
    const r = await transport(batch);
    if (r.ok) sent += batch.length;
    else failedBatches++;
  }
  return { sent, failedBatches };
}

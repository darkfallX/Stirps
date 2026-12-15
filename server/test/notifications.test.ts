import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushMessage } from '../src/notifications.ts';
import { registrationStatus, sendPushNotification, tokensFor, upsertRegistration, validateRegistration } from '../src/notifications.ts';
import { memDb } from './helpers.ts';

const TOKEN = 'ExponentPushToken[abcdefghij1234567890]';
const LAUNCH = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';

test('validation accepts Expo tokens and real addresses only', () => {
  assert.equal(validateRegistration({ token: TOKEN, platform: 'android', launches: [LAUNCH, LAUNCH] }).ok, true);
  const v = validateRegistration({ token: TOKEN, platform: 'android', launches: [LAUNCH, LAUNCH] });
  assert.ok(v.ok && v.value.launches.length === 1);
  for (const bad of [
    {},
    { token: 'fcm-token', platform: 'android' },
    { token: TOKEN, platform: 'web' },
    { token: TOKEN, platform: 'ios', wallet: 'nope' },
    { token: TOKEN, platform: 'ios', launches: ['nope'] },
    { token: TOKEN, platform: 'ios', launches: Array(51).fill(LAUNCH) },
  ]) {
    assert.equal(validateRegistration(bad).ok, false, JSON.stringify(bad));
  }
});

test('upsert, status counts without tokens, and per-launch targeting', () => {
  const db = memDb();
  const reg = (token: string, platform: 'android' | 'ios', launches: string[]) => upsertRegistration(db, { token, platform, wallet: null, launches }, 1);
  reg(TOKEN, 'android', [LAUNCH]);
  reg(TOKEN, 'android', []); // update, not duplicate
  reg('ExponentPushToken[zzzzzzzzzzzzzzzz]', 'ios', [LAUNCH]);
  const s = registrationStatus(db);
  assert.deepEqual(s, { devices: 2, android: 1, ios: 1 });
  assert.equal(JSON.stringify(s).includes('ExponentPushToken'), false);
  assert.deepEqual(tokensFor(db, LAUNCH), ['ExponentPushToken[zzzzzzzzzzzzzzzz]']);
  assert.equal(tokensFor(db, null).length, 2);
});

test('sendPushNotification batches by 100 and counts failures', async () => {
  const batches: PushMessage[][] = [];
  let call = 0;
  const transport = async (m: PushMessage[]) => {
    batches.push(m);
    return { ok: ++call !== 2, status: call === 2 ? 500 : 200 };
  };
  const tokens = Array.from({ length: 250 }, (_, i) => `ExponentPushToken[t${String(i).padStart(10, '0')}]`);
  const r = await sendPushNotification(transport, tokens, { title: 'Window open', body: 'Commit now', data: { launch: LAUNCH } });
  assert.deepEqual(batches.map((b) => b.length), [100, 100, 50]);
  assert.deepEqual(r, { sent: 150, failedBatches: 1 });
  assert.equal(batches[0]?.[0]?.title, 'Window open');
});

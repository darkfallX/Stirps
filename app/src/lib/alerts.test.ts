import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alertsFor } from './alerts.ts'

const NOW = 10_000n

test('reminders: open and close for an upcoming launch, close only once live', () => {
  const up = alertsFor('ADDR', { state: 'Live', windowStart: 20_000n, windowEnd: 30_000n }, 'Stirps Root', NOW)
  assert.deepEqual(
    up.map((a) => [a.kind, a.atSec, a.key]),
    [
      ['window_open', 20_000, 'ADDR:window_open'],
      ['window_close', 30_000, 'ADDR:window_close'],
    ],
  )
  assert.equal(up[0]?.url, 'stirps://launch/ADDR')
  assert.equal(up[0]?.title, 'Stirps Root is open')
  const live = alertsFor('ADDR', { state: 'Live', windowStart: 5_000n, windowEnd: 30_000n }, 'Stirps Root', NOW)
  assert.deepEqual(
    live.map((a) => a.kind),
    ['window_close'],
  )
})

test('reminders are never scheduled at or before now, nor for settled launches', () => {
  assert.deepEqual(alertsFor('A', { state: 'Live', windowStart: 5_000n, windowEnd: 10_000n }, 'X', NOW), [])
  assert.deepEqual(alertsFor('A', { state: 'Closed', windowStart: 20_000n, windowEnd: 30_000n }, 'X', NOW), [])
  assert.deepEqual(alertsFor('A', { state: 'Failed', windowStart: 20_000n, windowEnd: 30_000n }, 'X', NOW), [])
  for (const a of alertsFor('A', { state: 'Live', windowStart: 10_001n, windowEnd: 10_002n }, 'X', NOW))
    assert.ok(a.atSec > Number(NOW))
})

test('reminder copy has no arrows or em dashes', () => {
  for (const a of alertsFor('A', { state: 'Live', windowStart: 20_000n, windowEnd: 30_000n }, 'Coin', NOW))
    assert.doesNotMatch(`${a.title} ${a.body}`, /—|->|→/)
})

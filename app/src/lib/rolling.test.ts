import assert from 'node:assert/strict'
import { test } from 'node:test'
import { digitOffset, digitSlots } from './rolling.ts'

test('slots keep their key from the right as the value grows', () => {
  const a = digitSlots('$9.99')
  const b = digitSlots('$10.01')
  const key = (s: ReturnType<typeof digitSlots>, k: string) => s.find((x) => x.key === k)
  assert.deepEqual(key(a, 's0'), { key: 's0', kind: 'digit', digit: 9 })
  assert.deepEqual(key(b, 's0'), { key: 's0', kind: 'digit', digit: 1 })
  assert.deepEqual(key(a, 's2'), { key: 's2', kind: 'static', char: '.' })
  assert.deepEqual(key(b, 's2'), { key: 's2', kind: 'static', char: '.' })
  assert.equal(b.length, a.length + 1)
})

test('separators, signs and units stay static; every digit becomes a column', () => {
  const s = digitSlots('−1,234.5 SOL')
  assert.equal(s.filter((x) => x.kind === 'digit').length, 5)
  assert.deepEqual(
    s.filter((x) => x.kind === 'static').map((x) => (x.kind === 'static' ? x.char : '')),
    ['−', ',', '.', ' ', 'S', 'O', 'L'],
  )
  assert.deepEqual(digitSlots('--'), [
    { key: 's1', kind: 'static', char: '-' },
    { key: 's0', kind: 'static', char: '-' },
  ])
})

test('digit offset scrolls the 0 to 9 column', () => {
  assert.equal(digitOffset(0, 40), -0)
  assert.equal(digitOffset(7, 40), -280)
})

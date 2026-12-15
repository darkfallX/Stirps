import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DASH,
  MINUS,
  formatAgo,
  formatCount,
  formatCountdown,
  formatNumber,
  formatPct,
  formatSol,
  formatUsd,
  splitDecimal,
  truncateAddress,
} from './format.ts';

test('missing values render the honest placeholder, never 0', () => {
  for (const f of [formatUsd, formatPct, formatCountdown, formatCount, formatNumber]) {
    assert.equal(f(null as never), DASH);
    assert.equal(f(undefined as never), DASH);
    assert.equal(f(Number.NaN as never), DASH);
  }
  assert.equal(formatSol(null), DASH);
  assert.equal(truncateAddress(null), DASH);
  assert.equal(formatAgo(null, 0), DASH);
});

test('USD: grouping, tiny token prices keep significance, compact, true minus', () => {
  assert.equal(formatUsd(57.47), '$57.47');
  assert.equal(formatUsd(38288.05), '$38,288.05');
  assert.equal(formatUsd(0.00008549926331516541), '$0.0000855');
  assert.equal(formatUsd(0.32544820210031283), '$0.33');
  assert.equal(formatUsd(0.001990179889), '$0.00199');
  assert.equal(formatUsd(0), '$0.00');
  assert.equal(formatUsd(-12.5), `${MINUS}$12.50`);
  assert.equal(formatUsd(1_150_583.74, { compact: true }), '$1.15M');
  assert.equal(formatUsd(13_157.38, { compact: true }), '$13.2K');
  assert.equal(formatUsd(347_029, { compact: true }), '$347K');
  assert.equal(formatUsd(2.5e9, { compact: true }), '$2.5B');
  assert.equal(formatUsd(999, { compact: true }), '$999.00');
});

test('percent: signs, rounding to zero, true minus', () => {
  assert.equal(formatPct(15.04), '15.04%');
  assert.equal(formatPct(15.04, { signed: true }), '+15.04%');
  assert.equal(formatPct(-24.36, { signed: true }), `${MINUS}24.36%`);
  assert.equal(formatPct(0.001, { signed: true }), '0.00%');
  assert.equal(formatPct(11479.32), '11,479.32%');
  assert.equal(formatPct(46.8234, { decimals: 1 }), '46.8%');
});

test('SOL from lamports is exact (bigint), trims zeros', () => {
  assert.equal(formatSol(1_000_000_000n), '1 SOL');
  assert.equal(formatSol(220_000_000), '0.22 SOL');
  assert.equal(formatSol(123_456_789_012n), '123.4567 SOL');
  assert.equal(formatSol(5_000n, 9), '0.000005 SOL');
  assert.equal(formatSol(0), '0 SOL');
  assert.equal(formatSol(-1_500_000_000n), `${MINUS}1.5 SOL`);
  assert.equal(formatSol(12_345_678_000_000_000n), '12,345,678 SOL');
});

test('countdown formats and clamps', () => {
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(-5000), '00:00');
  assert.equal(formatCountdown(65_000), '01:05');
  assert.equal(formatCountdown(4 * 3600_000 + 12 * 60_000 + 9_000), '04:12:09');
  assert.equal(formatCountdown(2 * 86_400_000 + 4 * 3600_000 + 59_000), '2d 04h');
});

test('addresses, counts, splitDecimal, ago', () => {
  assert.equal(truncateAddress('AQKssAt8NPiwUgbg9L4U9PY6jECM5nYBWT1q7ztHfpGo'), 'AQKs…fpGo');
  assert.equal(truncateAddress('AQKssAt8NPiwUgbg9L4U9PY6jECM5nYBWT1q7ztHfpGo', 6, 4), 'AQKssA…fpGo');
  assert.equal(truncateAddress('short'), 'short');
  assert.equal(formatCount(1518), '1,518');
  assert.equal(formatCount(715.6), '716');
  assert.deepEqual(splitDecimal('$38,288.05'), { whole: '$38,288', fraction: '.05' });
  assert.deepEqual(splitDecimal('$1.15M'), { whole: '$1', fraction: '.15M' });
  assert.deepEqual(splitDecimal('$999'), { whole: '$999', fraction: '' });
  const now = Date.parse('2026-12-14T01:00:00Z');
  assert.equal(formatAgo(now - 10_000, now), 'just now');
  assert.equal(formatAgo(now - 5 * 60_000, now), '5m ago');
  assert.equal(formatAgo(now - 3 * 3600_000, now), '3h ago');
  assert.equal(formatAgo(now - 2 * 86_400_000, now), '2d ago');
});

test('long countdown format', async () => {
  const { formatDuration } = await import('./format.ts')
  assert.equal(formatDuration(null), DASH)
  assert.equal(formatDuration(-1), '00s')
  assert.equal(formatDuration(8_000), '08s')
  assert.equal(formatDuration(14 * 60_000 + 8_000), '14m 08s')
  assert.equal(formatDuration(23 * 3600_000 + 14 * 60_000 + 8_000), '23h 14m 08s')
  assert.equal(formatDuration(2 * 86_400_000 + 4 * 3600_000 + 10 * 60_000), '2d 04h 10m')
})

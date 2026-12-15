// Deterministic formatters. No React Native imports, so Node's test runner can
// run them directly. Every function returns the honest placeholder for missing data.

/** Shown wherever a value is unknown. Never a made-up number. */
export const DASH = '--';

/** True minus sign (U+2212), so negative numbers align with tabular digits. */
export const MINUS = '−';

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Fixed decimals with thousands separators, true minus. */
export function formatNumber(n: number | null | undefined, decimals = 0): string {
  if (!isNum(n)) return DASH;
  const fixed = Math.abs(n).toFixed(decimals);
  const [i, f] = fixed.split('.');
  const body = f ? `${group(i ?? '0')}.${f}` : group(i ?? '0');
  return n < 0 && Number(fixed) !== 0 ? `${MINUS}${body}` : body;
}

/**
 * USD. Large values get 2 decimals (or compact K/M/B); tiny token prices keep
 * 4 significant digits so $0.00008549 doesn't collapse to $0.00.
 */
export function formatUsd(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (!isNum(n)) return DASH;
  const sign = n < 0 ? MINUS : '';
  const a = Math.abs(n);
  if (opts.compact && a >= 1_000) {
    const units: [number, string][] = [
      [1e9, 'B'],
      [1e6, 'M'],
      [1e3, 'K'],
    ];
    for (const [v, s] of units) {
      if (a >= v) return `${sign}$${trimZeros((a / v).toFixed(a / v >= 100 ? 0 : a / v >= 10 ? 1 : 2))}${s}`;
    }
  }
  if (a === 0) return '$0.00';
  if (a >= 0.01) return `${sign}$${formatNumber(a, 2)}`;
  return `${sign}$${trimZeros(a.toPrecision(4))}`;
}

function trimZeros(s: string): string {
  if (s.includes('e')) return s;
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Splits a formatted value into its whole and fractional parts (for a muted decimal). */
export function splitDecimal(formatted: string): { whole: string; fraction: string } {
  const i = formatted.indexOf('.');
  if (i < 0) return { whole: formatted, fraction: '' };
  // Keep a suffix like K/M/B or % with the fraction.
  return { whole: formatted.slice(0, i), fraction: formatted.slice(i) };
}

export const LAMPORTS_PER_SOL = 1_000_000_000n;

/** Lamports to SOL with up to `decimals` decimals (trailing zeros trimmed), exact via bigint. */
export function formatSol(lamports: bigint | number | null | undefined, decimals = 4): string {
  if (lamports === null || lamports === undefined) return DASH;
  if (typeof lamports === 'number' && !Number.isFinite(lamports)) return DASH;
  const l = BigInt(lamports);
  const neg = l < 0n;
  const abs = neg ? -l : l;
  const whole = abs / LAMPORTS_PER_SOL;
  const frac = (abs % LAMPORTS_PER_SOL).toString().padStart(9, '0').slice(0, decimals).replace(/0+$/, '');
  return `${neg ? MINUS : ''}${group(whole.toString())}${frac ? `.${frac}` : ''} SOL`;
}

/** Percentage with optional sign. `12.3456` -> `12.35%`, signed -> `+12.35%`. */
export function formatPct(n: number | null | undefined, opts: { signed?: boolean; decimals?: number } = {}): string {
  if (!isNum(n)) return DASH;
  const d = opts.decimals ?? 2;
  const body = formatNumber(Math.abs(n), d);
  if (Number(Math.abs(n).toFixed(d)) === 0) return `${body}%`;
  if (n < 0) return `${MINUS}${body}%`;
  return `${opts.signed ? '+' : ''}${body}%`;
}

/** Countdown: `2d 04h`, `04:12:09`, `12:09`, never negative. */
export function formatCountdown(ms: number | null | undefined): string {
  if (!isNum(ms)) return DASH;
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (x: number) => String(x).padStart(2, '0');
  if (d > 0) return `${d}d ${p(h)}h`;
  if (h > 0) return `${p(h)}:${p(m)}:${p(s)}`;
  return `${p(m)}:${p(s)}`;
}

/** `AQKssAt8NPiw…7ztHfpGo` style shortening. */
export function truncateAddress(addr: string | null | undefined, head = 4, tail = 4): string {
  if (!addr) return DASH;
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

/** Whole numbers with separators: `1518` -> `1,518`. */
export function formatCount(n: number | null | undefined): string {
  return isNum(n) ? formatNumber(Math.round(n), 0) : DASH;
}

/** `3m ago`, `2h ago`, `just now`. */
export function formatAgo(thenMs: number | null | undefined, nowMs: number): string {
  if (!isNum(thenMs)) return DASH;
  const s = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

/** Long countdown: `2d 04h 10m`, `23h 14m 08s`, `14m 08s`, `08s`. Never negative. */
export function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return DASH
  const total = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(total / 86_400)
  const h = Math.floor((total % 86_400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const p = (x: number) => String(x).padStart(2, '0')
  if (d > 0) return `${d}d ${p(h)}h ${p(m)}m`
  if (h > 0) return `${h}h ${p(m)}m ${p(s)}s`
  if (m > 0) return `${m}m ${p(s)}s`
  return `${p(s)}s`
}

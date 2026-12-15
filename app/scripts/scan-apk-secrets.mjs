// Asserts that no server secret from .env appears anywhere in a built APK.
//   node scripts/scan-apk-secrets.mjs <extracted-apk-dir> <apk-file> [path/to/.env]
// Reads the secrets in memory and prints ONLY a verdict per secret name and
// the number of files scanned. It never prints a secret, a match offset or
// surrounding bytes. Exit code 1 if anything is found.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [dir, apk, envPath = resolve(import.meta.dirname, '../../.env')] = process.argv.slice(2)
if (!dir || !apk) {
  console.error('usage: scan-apk-secrets.mjs <extracted-apk-dir> <apk-file> [.env]')
  process.exit(2)
}
const env = Object.fromEntries(
  readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
)

/** Every encoding a secret could plausibly appear in. */
function needles(name) {
  const v = env[name]
  if (!v) return null
  const out = [Buffer.from(v, 'utf8'), Buffer.from(v, 'utf16le')]
  if (/^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0) {
    const raw = Buffer.from(v, 'hex')
    out.push(Buffer.from(v.toLowerCase()), Buffer.from(v.toUpperCase()), raw, Buffer.from(raw.toString('base64')), Buffer.from(raw.toString('base64url')))
  }
  return out.filter((b) => b.length >= 8)
}

function* files(d) {
  for (const e of readdirSync(d)) {
    const p = join(d, e)
    if (statSync(p).isDirectory()) yield* files(p)
    else yield p
  }
}

const targets = [...files(dir), apk]
let failed = false
for (const name of ['CG_PRO_KEY', 'SEEKER_PASS_SIGNER_SECRET', 'DEVNET_FAUCET_SECRET']) {
  const ns = needles(name)
  if (!ns) {
    console.log(`${name}: NOT SET in .env (nothing to scan for)`)
    continue
  }
  let hit = false
  for (const f of targets) {
    const buf = readFileSync(f)
    if (ns.some((n) => buf.indexOf(n) !== -1)) {
      hit = true
      break
    }
  }
  console.log(`${name}: ${hit ? 'FOUND' : 'CLEAN'}`)
  failed ||= hit
}
console.log(`scanned ${targets.length} files (every APK entry + the APK itself)`)
process.exit(failed ? 1 : 0)

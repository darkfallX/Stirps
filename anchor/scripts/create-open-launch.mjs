// Creates ONE more live devnet launch, "Stirps Fair" (FAIR), launch_id 3,
// open until 2026-12-31 23:59:59 UTC, so anyone can test a commit after the
// ROOT window closes. Touches nothing else: no Config, ROOT or STPD.
// Idempotent: if the launch (or its mint) already exists, it says so and stops.
// Devnet only (refuses mainnet URLs and checks the devnet genesis hash).
// Prints public addresses and signatures only.
//
//   RPC_URL=https://api.devnet.solana.com KEYS_DIR=~/stirps-keys node anchor/scripts/create-open-launch.mjs
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as L from '../tests/integration/lib.mjs'

const RPC_URL = process.env.RPC_URL ?? 'https://api.devnet.solana.com'
const KEYS_DIR = (process.env.KEYS_DIR ?? join(homedir(), 'stirps-keys')).replace(/^~/, homedir())
const SEED_DIR = join(KEYS_DIR, 'devnet-seed')
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const COIN = 1_000_000n
const LAUNCH_ID = 3n
const NAME = 'Stirps Fair'
const SYMBOL = 'FAIR'
const WINDOW_END = BigInt(Math.floor(Date.parse('2026-12-31T23:59:59Z') / 1000))

const rpc = L.makeRpc(RPC_URL)
const link = (kind, x) => `https://explorer.solana.com/${kind}/${x}?cluster=devnet`
const log = (...a) => console.log(...a)

if (/mainnet/i.test(RPC_URL)) throw new Error('Refusing: this script is devnet-only.')
if ((await rpc.call('getGenesisHash')) !== DEVNET_GENESIS) throw new Error('Refusing: RPC is not Solana devnet.')

mkdirSync(SEED_DIR, { recursive: true, mode: 0o700 })
const deployer = L.loadKeypair(join(KEYS_DIR, 'devnet-deployer.json'))
function keypairAt(name) {
  const p = join(SEED_DIR, `${name}.json`)
  if (!existsSync(p)) {
    const seed = randomBytes(32)
    const kp = L.keypairFromSeed(seed)
    writeFileSync(p, JSON.stringify([...seed, ...kp.publicKey]), { mode: 0o600 })
  }
  return L.loadKeypair(p)
}
async function send(label, ixs, signers) {
  const r = await rpc.send(ixs, deployer, signers)
  log(`  ${label}: ${r.signature}${r.cu ? ` (${r.cu} CU)` : ''}`)
  log(`    ${link('tx', r.signature)}`)
  return r.signature
}

const a = L.stirpsPdas(deployer.address, LAUNCH_ID)
log(`devnet · program ${L.STIRPS} · creator ${deployer.address}`)
log(`balance before: ${Number(await rpc.lamports(deployer.address)) / 1e9} SOL`)
if (!(await rpc.account(L.configPda()))) throw new Error('Config is missing on devnet; run seed-devnet.mjs first.')
if (await rpc.account(a.launch)) {
  log(`launch_id ${LAUNCH_ID} already exists: ${a.launch}\n  ${link('address', a.launch)}\nNothing to do.`)
  process.exit(0)
}

// ---- Fixed-supply Token-2022 coin, same proven setup as ROOT (seed-devnet.mjs).
const tmDisc = (n) => createHash('sha256').update(`spl_token_metadata_interface:${n}`).digest().subarray(0, 8)
const borshStr = (s) => Buffer.concat([L.u32(Buffer.byteLength(s)), Buffer.from(s)])
const sale = 10_000n * COIN
const pool = 8_000n * COIN
const mintKp = keypairAt(`mint-${SYMBOL}`)
if (await rpc.account(mintKp.address)) {
  log(`  mint ${SYMBOL} exists: ${mintKp.address}`)
} else {
  const base = 234 // mint + MetadataPointer
  const metaLen = 4 + 32 + 32 + 4 + Buffer.byteLength(NAME) + 4 + Buffer.byteLength(SYMBOL) + 4 + 0 + 4
  const mint = mintKp.address
  await send(
    `create ${SYMBOL} mint`,
    [
      L.sysCreateAccount(deployer.address, mint, await rpc.rentExempt(base + metaLen), base, L.TOKEN_2022),
      L.ix(L.TOKEN_2022, [L.W(mint)], Buffer.concat([L.u8(39), L.u8(0), Buffer.alloc(32), Buffer.from(L.pk(mint))])), // pointer, no authority
      L.initMint2(mint, 6, deployer.address, null, L.TOKEN_2022), // no freeze authority
      L.ix(L.TOKEN_2022, [L.W(mint), L.R(deployer.address), L.R(mint), L.S(deployer.address)], Buffer.concat([tmDisc('initialize_account'), borshStr(NAME), borshStr(SYMBOL), borshStr('')])),
      L.ix(L.TOKEN_2022, [L.W(mint), L.S(deployer.address)], Buffer.concat([tmDisc('update_the_authority'), Buffer.alloc(32)])), // metadata frozen
      L.ataCreate(deployer.address, deployer.address, mint, L.TOKEN_2022),
      L.mintTo(mint, L.ataOf(deployer.address, mint, L.TOKEN_2022), deployer.address, sale + pool, L.TOKEN_2022),
      L.revokeAuthority(mint, deployer.address, 0, L.TOKEN_2022), // fixed supply
    ],
    [deployer, mintKp],
  )
}
log(`  mint ${mintKp.address}\n    ${link('address', mintKp.address)}`)

// ---- The launch: ROOT's terms, open until the end of 2026.
const now = BigInt(await rpc.clock())
const p = {
  launchId: LAUNCH_ID,
  coinsForSale: sale,
  poolCoins: pool,
  priceNum: 1n, // 0.0001 SOL per coin
  priceDen: 10n,
  perPhoneCap: 1_000n * COIN, // 10 levels of 100 coins: 0.01 to 0.1 SOL
  windowStart: now - 60n,
  windowEnd: WINDOW_END,
  minRaise: 50_000_000n,
  poolShareBps: 8000,
  tgeBps: 5000,
  vestingSecs: 7n * 86_400n,
  unsoldPolicy: 'ReturnToCreator',
  poolReserve: 220_000_000n,
}
await send(`create_launch ${SYMBOL}`, [L.ixCreateLaunch(deployer.address, mintKp.address, L.TOKEN_2022, p)], [deployer])
log(`\n${NAME} (${SYMBOL}) launch ${a.launch}\n  ${link('address', a.launch)}`)
log(`  window ${new Date(Number(p.windowStart) * 1000).toISOString()} to ${new Date(Number(WINDOW_END) * 1000).toISOString()}`)
log(`balance after: ${Number(await rpc.lamports(deployer.address)) / 1e9} SOL`)

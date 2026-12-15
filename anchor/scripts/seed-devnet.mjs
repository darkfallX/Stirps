// Seeds Stirps on Solana devnet (or a local validator for a dry run):
//   1. initialize_config with the persistent devnet pass signer (if missing);
//   2. "Stirps Root" (ROOT): a live 72-hour fair launch anyone can commit to;
//   3. "Stirps Demo" (STPD): the whole lifecycle on chain. Three judge-pass
//      commits (levels 1, 10, 10, oversubscribed), close_window (equal split),
//      open_pool on the real Raydium CPMM with LP burned, one buyer claim and
//      the creator's proceeds.
// Resumable: each step checks on-chain state first, so rerunning continues
// where it stopped and never double-spends.
//
// Prints public addresses, signatures and explorer links only. Keys are read
// from KEYS_DIR (outside git) and never printed.
//
//   RPC_URL=https://api.devnet.solana.com KEYS_DIR=~/stirps-keys node anchor/scripts/seed-devnet.mjs
//   RPC_URL=http://127.0.0.1:8899 LOCAL=1 ... (dry run on a local validator; airdrops the deployer)
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as L from '../tests/integration/lib.mjs'

const RPC_URL = process.env.RPC_URL ?? 'https://api.devnet.solana.com'
const LOCAL = process.env.LOCAL === '1'
const KEYS_DIR = (process.env.KEYS_DIR ?? join(homedir(), 'stirps-keys')).replace(/^~/, homedir())
const SEED_DIR = join(KEYS_DIR, LOCAL ? 'local-seed' : 'devnet-seed')
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const SOL = 1_000_000_000n
const COIN = 1_000_000n // 6 decimals
const OFF = { state: 316, creatorSolClaimed: 317 }
const STATE = ['Live', 'Closed', 'PoolOpen', 'Failed']

const rpc = L.makeRpc(RPC_URL)
const link = (kind, x) => `https://explorer.solana.com/${kind}/${x}?cluster=${LOCAL ? `custom&customUrl=${encodeURIComponent(RPC_URL)}` : 'devnet'}`
const log = (...a) => console.log(...a)

// ------------------------------------------------------------------ safety
if (/mainnet/i.test(RPC_URL)) throw new Error('Refusing: this script is devnet-only.')
const genesis = await rpc.call('getGenesisHash')
if (!LOCAL && genesis !== DEVNET_GENESIS) throw new Error('Refusing: RPC is not Solana devnet.')
if (LOCAL && !/127\.0\.0\.1|localhost/.test(RPC_URL)) throw new Error('LOCAL=1 needs a localhost RPC.')

mkdirSync(SEED_DIR, { recursive: true, mode: 0o700 })
const deployer = L.loadKeypair(join(KEYS_DIR, 'devnet-deployer.json'))
const passSigner = L.loadKeypair(join(KEYS_DIR, 'devnet-pass-signer.json'))
function keypairAt(name) {
  const p = join(SEED_DIR, `${name}.json`)
  if (!existsSync(p)) {
    const seed = randomBytes(32)
    const kp = L.keypairFromSeed(seed)
    writeFileSync(p, JSON.stringify([...seed, ...kp.publicKey]), { mode: 0o600 })
  }
  return L.loadKeypair(p)
}
const summaryPath = join(SEED_DIR, 'summary.json')
const summary = existsSync(summaryPath) ? JSON.parse(readFileSync(summaryPath, 'utf8')) : {}
const save = () => writeFileSync(summaryPath, JSON.stringify(summary, null, 2))
async function send(label, ixs, payer, signers = [payer]) {
  const r = await rpc.send(ixs, payer, signers)
  log(`  ${label}: ${r.signature}${r.cu ? ` (${r.cu} CU)` : ''}`)
  log(`    ${link('tx', r.signature)}`)
  return r.signature
}

log(`RPC ${LOCAL ? 'local validator' : 'devnet'} · program ${L.STIRPS}`)
log(`deployer ${deployer.address} · pass signer ${passSigner.address}`)
if (LOCAL && (await rpc.lamports(deployer.address)) < 20n * SOL) await rpc.airdrop(deployer.address, 50)
log(`deployer balance ${Number(await rpc.lamports(deployer.address)) / 1e9} SOL`)

// ------------------------------------------------------------------ Token-2022 metadata (spl-token-metadata-interface)
const tmDisc = (name) => createHash('sha256').update(`spl_token_metadata_interface:${name}`).digest().subarray(0, 8)
const borshStr = (s) => Buffer.concat([L.u32(Buffer.byteLength(s)), Buffer.from(s)])
const tmInitialize = (mint, updateAuthority, mintAuthority, name, symbol, uri) =>
  L.ix(L.TOKEN_2022, [L.W(mint), L.R(updateAuthority), L.R(mint), L.S(mintAuthority)], Buffer.concat([tmDisc('initialize_account'), borshStr(name), borshStr(symbol), borshStr(uri)]))
/** Sets the metadata update authority to None: name and symbol can never change. */
const tmFreezeAuthority = (mint, current) => L.ix(L.TOKEN_2022, [L.W(mint), L.S(current)], Buffer.concat([tmDisc('update_the_authority'), Buffer.alloc(32)]))
/** MetadataPointer with no authority (cannot be repointed), pointing at the mint itself. */
const initPointerImmutable = (mint) => L.ix(L.TOKEN_2022, [L.W(mint)], Buffer.concat([L.u8(39), L.u8(0), Buffer.alloc(32), Buffer.from(L.pk(mint))]))

/** Fixed-supply Token-2022 coin: on-chain name and symbol, no mint, freeze or metadata authority. */
async function makeCoin(name, symbol, supply) {
  const mintKp = keypairAt(`mint-${symbol}`)
  if (await rpc.account(mintKp.address)) {
    log(`  mint ${symbol} exists: ${mintKp.address}`)
    return mintKp.address
  }
  const base = 234 // mint + MetadataPointer
  const metaLen = 4 + 32 + 32 + 4 + Buffer.byteLength(name) + 4 + Buffer.byteLength(symbol) + 4 + 0 + 4
  const ata = L.ataOf(deployer.address, mintKp.address, L.TOKEN_2022)
  await send(
    `create ${symbol} mint`,
    [
      L.sysCreateAccount(deployer.address, mintKp.address, await rpc.rentExempt(base + metaLen), base, L.TOKEN_2022),
      initPointerImmutable(mintKp.address),
      L.initMint2(mintKp.address, 6, deployer.address, null, L.TOKEN_2022),
      tmInitialize(mintKp.address, deployer.address, deployer.address, name, symbol, ''),
      tmFreezeAuthority(mintKp.address, deployer.address),
      L.ataCreate(deployer.address, deployer.address, mintKp.address, L.TOKEN_2022),
      L.mintTo(mintKp.address, ata, deployer.address, supply, L.TOKEN_2022),
      L.revokeAuthority(mintKp.address, deployer.address, 0, L.TOKEN_2022),
    ],
    deployer,
    [deployer, mintKp],
  )
  log(`    mint ${link('address', mintKp.address)}`)
  return mintKp.address
}

const launchState = async (launch) => {
  const a = await rpc.account(launch)
  return a ? { state: STATE[a.data[OFF.state]], creatorSolClaimed: a.data[OFF.creatorSolClaimed] === 1 } : null
}

function params(o) {
  return {
    priceNum: 1n, // 1/10 lamport per base unit = 0.0001 SOL per coin
    priceDen: 10n,
    perPhoneCap: 1_000n * COIN, // levels of 100 coins; 10/10 deposits 0.1 SOL
    minRaise: 50_000_000n, // 0.05 SOL
    poolShareBps: 8000,
    tgeBps: 5000,
    vestingSecs: 7n * 86_400n,
    unsoldPolicy: 'ReturnToCreator',
    poolReserve: 220_000_000n,
    ...o,
  }
}

// ------------------------------------------------------------------ 1. config
log('\n1. Config')
const config = L.configPda()
const cfg = await rpc.account(config)
if (!cfg) {
  await send('initialize_config', [L.ixInitializeConfig(deployer.address, passSigner.address)], deployer)
} else {
  const onChainSigner = L.b58enc(cfg.data.subarray(8 + 32, 8 + 64))
  log(`  exists; pass signer on chain ${onChainSigner}`)
  if (onChainSigner !== passSigner.address) throw new Error('Config pass signer differs from devnet-pass-signer.json; not continuing.')
}
log(`  Config PDA ${config}\n    ${link('address', config)}`)
summary.config = config
summary.passSigner = passSigner.address

// ------------------------------------------------------------------ 2. ROOT, live for 72 hours
log('\n2. Stirps Root (ROOT), live fair launch')
const ROOT_ID = 1n
const root = L.stirpsPdas(deployer.address, ROOT_ID)
if (!(await rpc.account(root.launch))) {
  const sale = 10_000n * COIN
  const pool = 8_000n * COIN
  const mint = await makeCoin('Stirps Root', 'ROOT', sale + pool)
  const now = BigInt(await rpc.clock())
  const p = params({ launchId: ROOT_ID, coinsForSale: sale, poolCoins: pool, windowStart: now - 5n, windowEnd: now + 72n * 3600n })
  summary.root = { launch: root.launch, mint, windowEnd: Number(p.windowEnd) }
  summary.root.createSig = await send('create_launch ROOT', [L.ixCreateLaunch(deployer.address, mint, L.TOKEN_2022, p)], deployer)
  save()
} else log(`  exists (${(await launchState(root.launch)).state})`)
log(`  ROOT launch ${root.launch}\n    ${link('address', root.launch)}`)

// ------------------------------------------------------------------ 3. STPD, the whole lifecycle
log('\n3. Stirps Demo (STPD), full lifecycle')
const DEMO_ID = 2n
const demo = L.stirpsPdas(deployer.address, DEMO_ID)
summary.demo ??= { launch: demo.launch, sigs: {} }
const sigs = summary.demo.sigs
const buyers = [1, 10, 10].map((level, i) => ({ level, kp: keypairAt(`buyer${i + 1}`), code: null, mint: null }))
// Judge codes live only in SEED_DIR; the pseudo-mints derived from them are public.
const codesPath = join(SEED_DIR, 'judge-codes.json')
if (!existsSync(codesPath)) writeFileSync(codesPath, JSON.stringify(buyers.map(() => `seed-${randomBytes(12).toString('hex')}`)), { mode: 0o600 })
const codes = JSON.parse(readFileSync(codesPath, 'utf8'))
buyers.forEach((b, i) => {
  b.code = codes[i]
  b.mint = L.judgePseudoMint(b.code)
})

let demoMint
if (!(await rpc.account(demo.launch))) {
  const sale = 1_500n * COIN
  const pool = 1_200n * COIN
  demoMint = await makeCoin('Stirps Demo', 'STPD', sale + pool)
  // Fund the three buyers first so the 60-second window is spent only on commits.
  for (const b of buyers) {
    const need = (BigInt(b.level) * 100n * COIN) / 10n + 10_000_000n
    if ((await rpc.lamports(b.kp.address)) < need) await send(`fund buyer ${b.kp.address.slice(0, 6)}`, [L.sysTransfer(deployer.address, b.kp.address, need)], deployer)
  }
  const now = BigInt(await rpc.clock())
  const p = params({ launchId: DEMO_ID, coinsForSale: sale, poolCoins: pool, windowStart: now - 5n, windowEnd: now + 60n })
  summary.demo.mint = demoMint
  summary.demo.windowEnd = Number(p.windowEnd)
  sigs.create = await send('create_launch STPD', [L.ixCreateLaunch(deployer.address, demoMint, L.TOKEN_2022, p)], deployer)
  save()
} else {
  demoMint = summary.demo.mint
  log(`  exists (${(await launchState(demo.launch)).state})`)
}
summary.demo.buyers = buyers.map((b) => ({ wallet: b.kp.address, level: b.level, judgeMint: b.mint }))

let st = await launchState(demo.launch)
if (st.state === 'Live') {
  for (const [i, b] of buyers.entries()) {
    if (await rpc.account(L.commitPda(demo.launch, b.mint))) continue
    if ((await rpc.clock()) >= summary.demo.windowEnd) throw new Error('STPD window ended before all commits landed; rerun after fail/close.')
    const expiry = (await rpc.clock()) + 300
    const msg = L.passMessage({ judge: true, launch: demo.launch, buyer: b.kp.address, mint: b.mint, expiry })
    sigs[`commit${i + 1}`] = await send(`commit_with_pass level ${b.level}/10 (judge pass)`, [L.ixEd25519(passSigner, msg), L.ixCommitWithPass(b.kp.address, demo.launch, demo.solVault, b.mint, b.level, expiry, true)], b.kp)
    save()
  }
  log(`  waiting for the window to end at ${new Date(summary.demo.windowEnd * 1000).toISOString()}`)
  await rpc.waitUntilClock(summary.demo.windowEnd)
  sigs.closeWindow = await send('close_window (equal split)', [L.ixCloseWindow(demo.launch)], deployer)
  save()
  st = await launchState(demo.launch)
}
if (st.state === 'Closed') {
  const op = L.ixOpenPool(deployer.address, deployer.address, demoMint, L.TOKEN_2022, demo)
  sigs.openPool = await send('open_pool (Raydium CPMM, LP burned)', [L.computeLimit(400_000), op.ix], deployer)
  summary.demo.raydium = { poolState: demo.poolState, lpMint: op.raydium.lpMint, wsolIsToken0: op.wsolFirst }
  save()
  st = await launchState(demo.launch)
}
if (st.state === 'PoolOpen') {
  const b = buyers[1]
  if (!sigs.claim) {
    sigs.claim = await send(`claim (buyer level ${b.level})`, [L.ixClaim(b.kp.address, demo.launch, demo, b.mint, demoMint, L.TOKEN_2022)], b.kp)
    save()
  }
  if (!(await launchState(demo.launch)).creatorSolClaimed) {
    sigs.creatorProceeds = await send('claim_creator_proceeds', [L.ixClaimCreatorProceeds(deployer.address, demo)], deployer)
    save()
  }
} else if (st.state === 'Failed') {
  throw new Error('STPD ended Failed; not expected with these commits.')
}
save()

log(`\n  STPD launch ${demo.launch}\n    ${link('address', demo.launch)}`)
log(`  Raydium CPMM pool_state ${demo.poolState}\n    ${link('address', demo.poolState)}`)
log(`\nDone. Deployer balance ${Number(await rpc.lamports(deployer.address)) / 1e9} SOL. Public summary: ${summaryPath}`)

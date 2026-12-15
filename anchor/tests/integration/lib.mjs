// Zero-dependency Solana helpers for the Stirps validator suite: base58,
// Ed25519 keys, PDA derivation (with an on-curve check), a legacy transaction
// encoder, JSON-RPC, SPL Token / Token-2022 / ATA instructions, and every
// Stirps instruction. Node built-ins only.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign } from 'node:crypto'
import { readFileSync } from 'node:fs'

// ------------------------------------------------------------------ base58
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function b58enc(bytes) {
  let zeros = 0
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++
  let n = 0n
  for (const b of bytes) n = n * 256n + BigInt(b)
  let out = ''
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out
    n /= 58n
  }
  return '1'.repeat(zeros) + out
}
export function b58dec(s) {
  let zeros = 0
  while (zeros < s.length && s[zeros] === '1') zeros++
  let n = 0n
  for (const c of s) {
    const v = ALPHABET.indexOf(c)
    if (v < 0) throw new Error(`bad base58 ${s}`)
    n = n * 58n + BigInt(v)
  }
  const body = []
  while (n > 0n) {
    body.unshift(Number(n % 256n))
    n /= 256n
  }
  const out = Uint8Array.from([...new Array(zeros).fill(0), ...body])
  if (out.length > 32) throw new Error('too long')
  const padded = new Uint8Array(32)
  padded.set(out, 32 - out.length)
  return padded
}
export const pk = (s) => b58dec(s)

// ------------------------------------------------------------------ keys
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex')
export function keypairFromSeed(seed) {
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(seed)]), format: 'der', type: 'pkcs8' })
  const der = createPublicKey(priv).export({ format: 'der', type: 'spki' })
  const pub = Uint8Array.from(der.subarray(der.length - 32))
  return { publicKey: pub, address: b58enc(pub), sign: (m) => Uint8Array.from(edSign(null, m, priv)) }
}
export function newKeypair() {
  const { privateKey } = generateKeyPairSync('ed25519')
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16)
  return keypairFromSeed(seed)
}
/** Solana CLI keypair file: 64-byte JSON array, seed first. */
export function loadKeypair(path) {
  return keypairFromSeed(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))).subarray(0, 32))
}
/** Grinds a keypair whose public key compares below/above `than` (byte order). */
export function grindKeypair(than, below) {
  for (let i = 0; i < 100_000; i++) {
    const k = newKeypair()
    const c = Buffer.compare(Buffer.from(k.publicKey), Buffer.from(than))
    if (below ? c < 0 : c > 0) return k
  }
  throw new Error('grind failed')
}

// ------------------------------------------------------------------ PDAs
const P = 2n ** 255n - 19n
const modp = (a) => ((a % P) + P) % P
function powmod(b, e) {
  let r = 1n
  b = modp(b)
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P
    b = (b * b) % P
    e >>= 1n
  }
  return r
}
const D = modp(-121665n * powmod(121666n, P - 2n))
const SQRT_M1 = powmod(2n, (P - 1n) / 4n)
/** Same acceptance as curve25519-dalek's CompressedEdwardsY::decompress. */
export function isOnCurve(bytes) {
  const b = Uint8Array.from(bytes)
  b[31] &= 0x7f
  let y = 0n
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i])
  y = modp(y)
  const u = modp(y * y - 1n)
  const v = modp(D * y * y + 1n)
  const v3 = (v * v * v) % P
  let x = (u * v3 % P) * powmod(u * v3 % P * v3 % P * v % P, (P - 5n) / 8n) % P
  const vx2 = (v * x % P) * x % P
  if (vx2 === u) return true
  if (vx2 === modp(-u)) return true // x * sqrt(-1) is a root
  void SQRT_M1
  return false
}
export function findPda(seeds, programId) {
  const pid = typeof programId === 'string' ? pk(programId) : programId
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256')
    for (const s of seeds) h.update(typeof s === 'string' ? Buffer.from(s, 'utf8') : Buffer.from(s))
    h.update(Buffer.from([bump]))
    h.update(Buffer.from(pid))
    h.update(Buffer.from('ProgramDerivedAddress'))
    const d = h.digest()
    if (!isOnCurve(d)) return { address: b58enc(d), bytes: Uint8Array.from(d), bump }
  }
  throw new Error('no pda')
}

// ------------------------------------------------------------------ byte helpers
export const u8 = (n) => Buffer.from([n])
export const u16 = (n) => {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(n)
  return b
}
export const u32 = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
export const u64 = (n) => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(n))
  return b
}
export const i64 = (n) => {
  const b = Buffer.alloc(8)
  b.writeBigInt64LE(BigInt(n))
  return b
}
export const disc = (ns, name) => createHash('sha256').update(`${ns}:${name}`).digest().subarray(0, 8)

// ------------------------------------------------------------------ program ids
export const SYSTEM = '11111111111111111111111111111111'
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const ED25519 = 'Ed25519SigVerify111111111111111111111111111'
export const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111'
export const IX_SYSVAR = 'Sysvar1nstructions1111111111111111111111111'
export const RENT_SYSVAR = 'SysvarRent111111111111111111111111111111111'
export const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111'
export const BPF_UPGRADEABLE = 'BPFLoaderUpgradeab1e11111111111111111111111'
export const NATIVE_MINT = 'So11111111111111111111111111111111111111112'
export const STIRPS = 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy'
export const CPMM = 'DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb'
export const AMM_CONFIG = '5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy'
export const CREATE_POOL_FEE = '3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy'

// ------------------------------------------------------------------ transactions
const meta = (address, signer, writable) => ({ address, signer, writable })
export const W = (a) => meta(a, false, true)
export const R = (a) => meta(a, false, false)
export const S = (a) => meta(a, true, false)
export const SW = (a) => meta(a, true, true)
export const ix = (programId, keys, data) => ({ programId, keys, data: Buffer.from(data) })

function shortvec(n) {
  const out = []
  for (;;) {
    let b = n & 0x7f
    n >>= 7
    if (n) b |= 0x80
    out.push(b)
    if (!n) return Buffer.from(out)
  }
}

/** Legacy transaction: returns the wire bytes, signed by `signers` (payer first). */
export function buildTx(ixs, payer, signers, blockhash) {
  const map = new Map()
  const add = (a, s, w) => {
    const e = map.get(a) ?? { address: a, signer: false, writable: false }
    e.signer ||= s
    e.writable ||= w
    map.set(a, e)
  }
  add(payer.address, true, true)
  for (const i of ixs) {
    for (const k of i.keys) add(k.address, k.signer, k.writable)
    add(i.programId, false, false)
  }
  const all = [...map.values()]
  const rank = (e) => (e.signer ? (e.writable ? 0 : 1) : e.writable ? 2 : 3)
  const keys = [all[0], ...all.slice(1).sort((a, b) => rank(a) - rank(b))]
  const index = new Map(keys.map((k, i) => [k.address, i]))
  const numSigners = keys.filter((k) => k.signer).length
  const header = Buffer.from([numSigners, keys.filter((k) => k.signer && !k.writable).length, keys.filter((k) => !k.signer && !k.writable).length])
  const body = [header, shortvec(keys.length), ...keys.map((k) => Buffer.from(pk(k.address))), Buffer.from(pk(blockhash)), shortvec(ixs.length)]
  for (const i of ixs) {
    body.push(u8(index.get(i.programId)), shortvec(i.keys.length), Buffer.from(i.keys.map((k) => index.get(k.address))), shortvec(i.data.length), i.data)
  }
  const message = Buffer.concat(body)
  const bySigner = new Map(signers.map((s) => [s.address, s]))
  const sigs = keys.slice(0, numSigners).map((k) => {
    const s = bySigner.get(k.address)
    if (!s) throw new Error(`missing signer ${k.address}`)
    return Buffer.from(s.sign(message))
  })
  return Buffer.concat([shortvec(numSigners), ...sigs, message])
}

// ------------------------------------------------------------------ RPC
export function makeRpc(url) {
  let id = 0
  const call = async (method, params = []) => {
    // Public RPCs (devnet) answer 429 under bursts: back off and retry rather than fail mid-flow.
    let j
    for (let attempt = 0; ; attempt++) {
      let res
      try {
        res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
      } catch (e) {
        // Dropped connection or timeout: retry the same request (reads and sends are idempotent by signature).
        if (attempt >= 8) throw e
        await new Promise((r) => setTimeout(r, 400 * 2 ** Math.min(attempt, 4)))
        continue
      }
      const limited = res.status === 429
      j = limited ? null : await res.json()
      if (!(limited || j?.error?.code === 429) || attempt >= 8) break
      await new Promise((r) => setTimeout(r, 400 * 2 ** Math.min(attempt, 4)))
    }
    if (!j) throw Object.assign(new Error(`${method}: rate limited`), { logs: [] })
    if (j.error) {
      const e = new Error(`${method}: ${j.error.message}`)
      e.logs = j.error.data?.logs ?? []
      e.rpcError = j.error
      throw e
    }
    return j.result
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const api = {
    call,
    sleep,
    async blockhash() {
      return (await call('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash
    },
    async account(address) {
      const r = await call('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }])
      if (!r.value) return null
      return { ...r.value, data: Buffer.from(r.value.data[0], 'base64') }
    },
    async lamports(address) {
      return BigInt((await call('getBalance', [address, { commitment: 'confirmed' }])).value)
    },
    async tokenAmount(address) {
      const a = await api.account(address)
      return a ? a.data.readBigUInt64LE(64) : null
    },
    async mintSupply(address) {
      const a = await api.account(address)
      return a.data.readBigUInt64LE(36)
    },
    async clock() {
      const a = await api.account(CLOCK_SYSVAR)
      return Number(a.data.readBigInt64LE(32))
    },
    async waitUntilClock(unix) {
      for (let i = 0; i < 600; i++) {
        if ((await api.clock()) >= unix) return
        await sleep(250)
      }
      throw new Error('clock never reached target')
    },
    async rentExempt(space) {
      return BigInt(await call('getMinimumBalanceForRentExemption', [space]))
    },
    async confirm(sig) {
      for (let i = 0; i < 120; i++) {
        const st = (await call('getSignatureStatuses', [[sig]])).value[0]
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
          if (st.err) throw Object.assign(new Error(`tx failed: ${JSON.stringify(st.err)}`), { txErr: st.err })
          return
        }
        await sleep(250)
      }
      throw new Error('confirm timeout')
    },
    /** Sends with preflight; returns { signature, size, cu, logs }. Throws with logs on failure. */
    async send(ixs, payer, signers = [payer]) {
      const bh = await api.blockhash()
      const wire = buildTx(ixs, payer, signers, bh)
      const signature = await call('sendTransaction', [wire.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }])
      await api.confirm(signature)
      let tx = null
      for (let i = 0; i < 40 && !tx; i++) {
        tx = await call('getTransaction', [signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }])
        if (!tx) await sleep(250)
      }
      return { signature, size: wire.length, cu: tx?.meta?.computeUnitsConsumed ?? null, logs: tx?.meta?.logMessages ?? [] }
    },
    async airdrop(address, sol) {
      const sig = await call('requestAirdrop', [address, sol * 1_000_000_000])
      await api.confirm(sig)
    },
  }
  return api
}

/** Asserts the send fails and that the failure text (message + logs) matches `pattern`. */
export async function expectFail(promise, pattern) {
  try {
    await promise
  } catch (e) {
    const text = `${e.message}\n${(e.logs ?? []).join('\n')}`
    if (!pattern.test(text)) throw new Error(`failed, but not with ${pattern}:\n${text.slice(0, 3000)}`)
    return text
  }
  throw new Error(`expected failure matching ${pattern}, but it succeeded`)
}

// ------------------------------------------------------------------ system / SPL
export const sysCreateAccount = (from, to, lamports, space, owner) =>
  ix(SYSTEM, [SW(from), SW(to)], Buffer.concat([u32(0), u64(lamports), u64(space), Buffer.from(pk(owner))]))
export const sysTransfer = (from, to, lamports) => ix(SYSTEM, [SW(from), W(to)], Buffer.concat([u32(2), u64(lamports)]))
export const computeLimit = (units) => ix(COMPUTE_BUDGET, [], Buffer.concat([u8(2), u32(units)]))

export const ataOf = (owner, mint, tokenProgram) => findPda([pk(owner), pk(tokenProgram), pk(mint)], ATA).address
export const ataCreate = (payer, owner, mint, tokenProgram) =>
  ix(ATA, [SW(payer), W(ataOf(owner, mint, tokenProgram)), R(owner), R(mint), R(SYSTEM), R(tokenProgram)], u8(1))

const coption = (key) => (key ? Buffer.concat([u8(1), Buffer.from(pk(key))]) : Buffer.concat([u8(0), Buffer.alloc(32)]))
export const initMint2 = (mint, decimals, authority, freeze, program) =>
  ix(program, [W(mint)], Buffer.concat([u8(20), u8(decimals), Buffer.from(pk(authority)), coption(freeze)]))
/** Token-2022 MetadataPointer Initialize (must precede InitializeMint2). */
export const initMetadataPointer = (mint, authority, metadataAddress) =>
  ix(TOKEN_2022, [W(mint)], Buffer.concat([u8(39), u8(0), Buffer.from(pk(authority)), Buffer.from(pk(metadataAddress))]))
export const mintTo = (mint, dest, authority, amount, program) => ix(program, [W(mint), W(dest), S(authority)], Buffer.concat([u8(7), u64(amount)]))
export const revokeAuthority = (mint, current, type, program) => ix(program, [W(mint), S(current)], Buffer.concat([u8(6), u8(type), u8(0)]))
export const transferChecked = (src, mint, dst, owner, amount, decimals, program) =>
  ix(program, [W(src), R(mint), W(dst), S(owner)], Buffer.concat([u8(12), u64(amount), u8(decimals)]))
export const closeAccount = (account, dest, owner, program) => ix(program, [W(account), W(dest), S(owner)], u8(9))

// ------------------------------------------------------------------ Stirps instructions
const sx = (name) => disc('global', name)
const pda = (...seeds) => findPda(seeds, STIRPS)

export const stirpsPdas = (creator, launchId) => {
  const launch = pda('launch', pk(creator), u64(launchId))
  const L = pk(launch.address)
  return {
    launch: launch.address,
    saleVault: pda('sale_vault', L).address,
    solVault: pda('sol_vault', L).address,
    poolPayer: pda('pool_payer', L).address,
    poolState: pda('pool_state', L).address,
  }
}
export const configPda = () => pda('config').address
export const commitPda = (launch, mint) => pda('commit', pk(launch), pk(mint)).address
export const programDataPda = () => findPda([pk(STIRPS)], BPF_UPGRADEABLE).address

export const ixInitializeConfig = (admin, passSigner) =>
  ix(STIRPS, [SW(admin), W(configPda()), R(STIRPS), R(programDataPda()), R(SYSTEM)], Buffer.concat([sx('initialize_config'), Buffer.from(pk(passSigner))]))
export const ixUpdatePassSigner = (admin, signer) => ix(STIRPS, [S(admin), W(configPda())], Buffer.concat([sx('update_pass_signer'), Buffer.from(pk(signer))]))

export function encodeParams(p) {
  return Buffer.concat([
    u64(p.launchId), u64(p.coinsForSale), u64(p.poolCoins), u64(p.priceNum), u64(p.priceDen), u64(p.perPhoneCap),
    i64(p.windowStart), i64(p.windowEnd), u64(p.minRaise), u16(p.poolShareBps), u16(p.tgeBps), i64(p.vestingSecs),
    u8(p.unsoldPolicy === 'Burn' ? 1 : 0), u64(p.poolReserve),
  ])
}
export const ixCreateLaunch = (creator, mint, tokenProgram, p) => {
  const a = stirpsPdas(creator, p.launchId)
  return ix(
    STIRPS,
    [SW(creator), W(a.launch), R(mint), W(ataOf(creator, mint, tokenProgram)), W(a.saleVault), W(a.solVault), W(a.poolPayer), R(a.poolState), R(tokenProgram), R(SYSTEM)],
    Buffer.concat([sx('create_launch'), encodeParams(p)]),
  )
}
export const ixCommitDirect = (buyer, launch, solVault, sgtMint, sgtTokenAccount, level) =>
  ix(STIRPS, [SW(buyer), W(launch), R(sgtMint), R(sgtTokenAccount), W(commitPda(launch, sgtMint)), W(solVault), R(SYSTEM)], Buffer.concat([sx('commit_direct'), u8(level)]))
export const ixCommitWithPass = (buyer, launch, solVault, mint, level, expiry, isJudge) =>
  ix(
    STIRPS,
    [SW(buyer), R(configPda()), W(launch), W(commitPda(launch, mint)), W(solVault), R(IX_SYSVAR), R(SYSTEM)],
    Buffer.concat([sx('commit_with_pass'), u8(level), Buffer.from(pk(mint)), i64(expiry), u8(isJudge ? 1 : 0)]),
  )
export const ixCloseWindow = (launch) => ix(STIRPS, [W(launch)], sx('close_window'))
/** Permissionless: a Closed launch with no pool 3 days after window_end becomes Failed (full refunds). */
export const ixFailStuckLaunch = (launch) => ix(STIRPS, [W(launch)], sx('fail_stuck_launch'))
export const ixClaimExcessRefund = (buyer, launch, solVault, mint) =>
  ix(STIRPS, [SW(buyer), R(launch), W(commitPda(launch, mint)), W(solVault), R(SYSTEM)], sx('claim_excess_refund'))
export const ixClaim = (buyer, launch, a, mint, coinMint, tokenProgram) =>
  ix(
    STIRPS,
    [SW(buyer), R(launch), W(commitPda(launch, mint)), R(coinMint), W(a.saleVault), W(ataOf(buyer, coinMint, tokenProgram)), W(a.solVault), R(tokenProgram), R(ATA), R(SYSTEM)],
    sx('claim'),
  )
export const ixRefund = (buyer, launch, solVault, mint) => ix(STIRPS, [SW(buyer), R(launch), W(commitPda(launch, mint)), W(solVault), R(SYSTEM)], sx('refund'))
export const ixReclaimFailed = (creator, a, coinMint, tokenProgram) =>
  ix(
    STIRPS,
    [SW(creator), W(a.launch), R(coinMint), W(a.saleVault), W(ataOf(creator, coinMint, tokenProgram)), W(a.poolPayer), R(tokenProgram), R(ATA), R(SYSTEM)],
    sx('reclaim_failed'),
  )
export const ixClaimCreatorProceeds = (creator, a) => ix(STIRPS, [SW(creator), W(a.launch), W(a.solVault), W(a.poolPayer), R(SYSTEM)], sx('claim_creator_proceeds'))
export const ixCloseCommit = (buyer, launch, mint) => ix(STIRPS, [SW(buyer), R(launch), W(commitPda(launch, mint))], sx('close_commit'))

/** Raydium CPMM PDAs for a Stirps pool_state. */
export function raydiumPdas(poolState, coinMint) {
  const ps = pk(poolState)
  return {
    authority: findPda(['vault_and_lp_mint_auth_seed'], CPMM).address,
    lpMint: findPda(['pool_lp_mint', ps], CPMM).address,
    coinVault: findPda(['pool_vault', ps, pk(coinMint)], CPMM).address,
    wsolVault: findPda(['pool_vault', ps, pk(NATIVE_MINT)], CPMM).address,
    observation: findPda(['observation', ps], CPMM).address,
  }
}

export function ixOpenPool(cranker, creator, coinMint, coinTokenProgram, a) {
  const wsolFirst = Buffer.compare(Buffer.from(pk(NATIVE_MINT)), Buffer.from(pk(coinMint))) < 0
  const r = raydiumPdas(a.poolState, coinMint)
  const [v0, v1] = wsolFirst ? [r.wsolVault, r.coinVault] : [r.coinVault, r.wsolVault]
  const names = ['cranker', 'launch', 'coin_mint', 'wsol_mint', 'sale_vault', 'sol_vault', 'pool_payer', 'pool_state', 'payer_wsol', 'payer_coin', 'payer_lp', 'creator', 'creator_coin_account', 'cpmm_program', 'amm_config', 'raydium_authority', 'lp_mint', 'token_0_vault', 'token_1_vault', 'observation_state', 'create_pool_fee', 'token_program', 'coin_token_program', 'associated_token_program', 'system_program', 'rent']
  return {
    wsolFirst,
    raydium: r,
    names,
    ix: ix(
      STIRPS,
      [
        S(cranker), W(a.launch), W(coinMint), R(NATIVE_MINT), W(a.saleVault), W(a.solVault), W(a.poolPayer), W(a.poolState),
        W(ataOf(a.poolPayer, NATIVE_MINT, TOKEN)), W(ataOf(a.poolPayer, coinMint, coinTokenProgram)), W(ataOf(a.poolPayer, r.lpMint, TOKEN)),
        R(creator), W(ataOf(creator, coinMint, coinTokenProgram)), R(CPMM), R(AMM_CONFIG), R(r.authority), W(r.lpMint), W(v0), W(v1),
        W(r.observation), W(CREATE_POOL_FEE), R(TOKEN), R(coinTokenProgram), R(ATA), R(SYSTEM), R(RENT_SYSVAR),
      ],
      sx('open_pool'),
    ),
  }
}

// ------------------------------------------------------------------ passes
export const CLUSTER_DEVNET = 1
export function passMessage({ judge, launch, buyer, mint, expiry }) {
  return Buffer.concat([Buffer.from(judge ? 'STIRPS_JUDGE_V1' : 'STIRPS_PASS_V1'), Buffer.from(pk(STIRPS)), u8(CLUSTER_DEVNET), Buffer.from(pk(launch)), Buffer.from(pk(buyer)), Buffer.from(pk(mint)), i64(expiry)])
}
export const judgePseudoMint = (code) => b58enc(createHash('sha256').update(`STIRPS_JUDGE_MINT${code}`).digest())

/** Ed25519 precompile instruction; `index` overrides the three instruction indices (u16::MAX = this ix). */
export function ixEd25519(signer, message, index = 0xffff) {
  const sig = signer.sign(message)
  const start = 16
  const pubOff = start
  const sigOff = start + 32
  const msgOff = start + 96
  const data = Buffer.concat([u8(1), u8(0), u16(sigOff), u16(index), u16(pubOff), u16(index), u16(msgOff), u16(message.length), u16(index), Buffer.from(signer.publicKey), Buffer.from(sig), message])
  return ix(ED25519, [], data)
}

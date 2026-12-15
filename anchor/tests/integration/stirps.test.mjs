// Stirps on a live solana-test-validator, against the REAL Raydium CPMM devnet
// bytecode (dumped once from devnet). Run by tests/integration/run.sh.
//   MODE=devnet  -> the devnet build: every instruction, passes, open_pool, claims
//   MODE=mainnet -> the mainnet build: commit_direct with a real SGT, no pass path
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as L from './lib.mjs'

const MODE = process.env.MODE ?? 'devnet'
const rpc = L.makeRpc(process.env.RPC ?? 'http://127.0.0.1:8899')
const admin = L.loadKeypair(process.env.ADMIN_KEYPAIR)
const sgtBuyer = L.loadKeypair(process.env.SGT_BUYER_KEYPAIR)
const SGT_MINT = '5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj'
const SGT_TOKEN_ACCOUNT = 'BLJGXXKnNdZEaXTGqZaaNoZ1UkkbD1dXht8DjVz2eeZV'
const passSigner = L.newKeypair()
const results = { cu: {}, size: {} }

// Launch account offsets (packed Borsh layout, see app/src/solana/stirps.ts).
const OFF = { capStar: 252, allocated: 260, leftover: 268, raised: 276, poolSol: 284, creatorSol: 292, poolCoins: 300, unsold: 308, state: 316, lpBurn: 391 }
const STATES = ['Live', 'Closed', 'PoolOpen', 'Failed']
async function launchState(addr) {
  const a = await rpc.account(addr)
  const g = (o) => a.data.readBigUInt64LE(o)
  return {
    state: STATES[a.data[OFF.state]],
    capStar: g(OFF.capStar),
    allocated: g(OFF.allocated),
    leftover: g(OFF.leftover),
    raised: g(OFF.raised),
    poolSol: g(OFF.poolSol),
    creatorSol: g(OFF.creatorSol),
    poolCoins: g(OFF.poolCoins),
    unsold: g(OFF.unsold),
    lpBurn: g(OFF.lpBurn),
  }
}

// ------------------------------------------------------------------ helpers
async function funded(sol = 10) {
  const k = L.newKeypair()
  await rpc.airdrop(k.address, sol)
  return k
}

/** Creates a coin mint, mints `amount` to the creator's ATA, optionally keeps authorities. */
async function makeCoin(creator, { amount, decimals = 6, t22 = false, keepMintAuth = false, freeze = false, mintKp = L.newKeypair() }) {
  const program = t22 ? L.TOKEN_2022 : L.TOKEN
  const space = t22 ? 234 : 82
  const ixs = [L.sysCreateAccount(creator.address, mintKp.address, await rpc.rentExempt(space), space, program)]
  if (t22) ixs.push(L.initMetadataPointer(mintKp.address, creator.address, mintKp.address))
  ixs.push(L.initMint2(mintKp.address, decimals, creator.address, freeze ? creator.address : null, program))
  ixs.push(L.ataCreate(creator.address, creator.address, mintKp.address, program))
  ixs.push(L.mintTo(mintKp.address, L.ataOf(creator.address, mintKp.address, program), creator.address, amount, program))
  if (!keepMintAuth) ixs.push(L.revokeAuthority(mintKp.address, creator.address, 0, program))
  await rpc.send(ixs, creator, [creator, mintKp])
  return { mint: mintKp.address, program, decimals }
}

let launchCounter = 1n
function params(o) {
  return {
    launchId: launchCounter++,
    priceNum: 1n,
    priceDen: 1n,
    minRaise: 100_000_000n,
    poolShareBps: 5000,
    tgeBps: 5000,
    vestingSecs: 4n,
    unsoldPolicy: 'ReturnToCreator',
    poolReserve: 220_000_000n,
    ...o,
  }
}
async function createLaunch(creator, coin, p) {
  const a = L.stirpsPdas(creator.address, p.launchId)
  await rpc.send([L.ixCreateLaunch(creator.address, coin.mint, coin.program, p)], creator)
  return a
}
async function commitPass(buyer, a, mint, level, { judge = false, expiry, signer = passSigner, message, index, solVault } = {}) {
  const exp = expiry ?? (await rpc.clock()) + 300
  const msg = message ?? L.passMessage({ judge, launch: a.launch, buyer: buyer.address, mint, expiry: exp })
  return rpc.send([L.ixEd25519(signer, msg, index), L.ixCommitWithPass(buyer.address, a.launch, solVault ?? a.solVault, mint, level, exp, judge)], buyer)
}

// ================================================================== MAINNET build
if (MODE === 'mainnet') {
  test('mainnet build: commit_direct with a REAL Seeker Genesis Token (frozen account), once per SGT', async () => {
    await rpc.airdrop(admin.address, 50)
    await rpc.airdrop(sgtBuyer.address, 10)
    const now = await rpc.clock()
    const coin = await makeCoin(admin, { amount: 3_000_000_000n })
    const p = params({ coinsForSale: 1_500_000_000n, poolCoins: 750_000_000n, perPhoneCap: 1_000_000_000n, windowStart: BigInt(now - 5), windowEnd: BigInt(now + 120) })
    const a = await createLaunch(admin, coin, p)
    const r = await rpc.send([L.ixCommitDirect(sgtBuyer.address, a.launch, a.solVault, SGT_MINT, SGT_TOKEN_ACCOUNT, 10)], sgtBuyer)
    results.cu.commit_direct = r.cu
    await L.expectFail(rpc.send([L.ixCommitDirect(sgtBuyer.address, a.launch, a.solVault, SGT_MINT, SGT_TOKEN_ACCOUNT, 1)], sgtBuyer), /already in use/)
    const other = await funded()
    await L.expectFail(rpc.send([L.ixCommitDirect(other.address, a.launch, a.solVault, SGT_MINT, SGT_TOKEN_ACCOUNT, 1)], other), /SgtWrongOwner|already in use/)
    // A non-SGT Token-2022 mint (our own coin) is refused.
    const fake = await makeCoin(admin, { amount: 1n, decimals: 0, t22: true })
    await L.expectFail(rpc.send([L.ixCommitDirect(admin.address, a.launch, a.solVault, fake.mint, L.ataOf(admin.address, fake.mint, L.TOKEN_2022), 1)], admin), /SgtNotInGroup|SgtNotAMint/)
  })

  test('mainnet build has NO commit_with_pass: the instruction does not exist', async () => {
    const now = await rpc.clock()
    const coin = await makeCoin(admin, { amount: 3_000_000_000n })
    const p = params({ coinsForSale: 1_500_000_000n, poolCoins: 750_000_000n, perPhoneCap: 1_000_000_000n, windowStart: BigInt(now - 5), windowEnd: BigInt(now + 120) })
    const a = await createLaunch(admin, coin, p)
    const buyer = await funded()
    await L.expectFail(commitPass(buyer, a, L.newKeypair().address, 1), /InstructionFallbackNotFound|Fallback functions are not supported|101/)
  })
}

// ================================================================== DEVNET build
if (MODE === 'devnet') {
  let creator
  let M // main oversubscribed launch
  let Mcoin
  let B // second live launch (replay target)
  let U // upcoming launch
  let F // undersubscribed, ReturnToCreator, Token-2022 coin
  let Fcoin
  let BURN
  let BURNcoin
  let FAIL
  let FAILcoin
  const phones = {}
  const JUDGE_CODE = 'judge-validator-test-1'
  const judgeMint = L.judgePseudoMint(JUDGE_CODE)

  test('a) initialize_config only by the upgrade authority; update_pass_signer only by admin', async () => {
    await rpc.airdrop(admin.address, 100)
    const stranger = await funded()
    await L.expectFail(rpc.send([L.ixInitializeConfig(stranger.address, stranger.address)], stranger), /ConstraintRaw|constraint/i)
    await rpc.send([L.ixInitializeConfig(admin.address, passSigner.address)], admin)
    await L.expectFail(rpc.send([L.ixUpdatePassSigner(stranger.address, stranger.address)], stranger), /ConstraintHasOne|has.?one/i)
    const tmp = L.newKeypair()
    await rpc.send([L.ixUpdatePassSigner(admin.address, tmp.address)], admin)
    await rpc.send([L.ixUpdatePassSigner(admin.address, passSigner.address)], admin)
    const cfg = await rpc.account(L.configPda())
    assert.equal(L.b58enc(cfg.data.subarray(40, 72)), passSigner.address)
  })

  test('b) create_launch refuses mint/freeze authorities; accepts fixed-supply classic and Token-2022; vaults funded atomically', async () => {
    creator = admin
    const now = await rpc.clock()
    const base = { coinsForSale: 1_500_000_000n, poolCoins: 750_000_000n, perPhoneCap: 1_000_000_000n, windowStart: BigInt(now - 2), windowEnd: BigInt(now + 120) }

    const withMintAuth = await makeCoin(creator, { amount: 3_000_000_000n, keepMintAuth: true })
    await L.expectFail(rpc.send([L.ixCreateLaunch(creator.address, withMintAuth.mint, L.TOKEN, params(base))], creator), /CoinHasMintAuthority/)
    const withFreeze = await makeCoin(creator, { amount: 3_000_000_000n, freeze: true })
    await L.expectFail(rpc.send([L.ixCreateLaunch(creator.address, withFreeze.mint, L.TOKEN, params(base))], creator), /CoinHasFreezeAuthority/)

    // Main coin: classic SPL, grinded BELOW WSOL so the pool uses order (coin, WSOL).
    Mcoin = await makeCoin(creator, { amount: 1_500_000_000n + 750_000_000n + 1_000n, mintKp: L.grindKeypair(L.pk(L.NATIVE_MINT), true) })
    const pM = params({ ...base, windowEnd: BigInt(now + 75) })
    const reserveBefore = await rpc.lamports(creator.address)
    M = await createLaunch(creator, Mcoin, pM)
    M.p = pM
    assert.equal(await rpc.tokenAmount(M.saleVault), 2_250_000_000n)
    assert.equal(await rpc.lamports(M.poolPayer), 220_000_000n)
    assert.equal(await rpc.lamports(M.solVault), await rpc.rentExempt(0))
    assert.ok(reserveBefore - (await rpc.lamports(creator.address)) > 220_000_000n)

    // Token-2022 metadata-pointer-only coin, grinded ABOVE WSOL (pool order WSOL, coin). Undersubscribed launch.
    Fcoin = await makeCoin(creator, { amount: 1_000_000_000n + 500_000_000n, t22: true, mintKp: L.grindKeypair(L.pk(L.NATIVE_MINT), false) })
    F = await createLaunch(creator, Fcoin, params({ coinsForSale: 1_000_000_000n, poolCoins: 500_000_000n, perPhoneCap: 1_000_000_000n, windowStart: BigInt(now - 2), windowEnd: BigInt(now + 75), minRaise: 1_000_000n }))
    assert.equal(await rpc.tokenAmount(F.saleVault), 1_500_000_000n)

    BURNcoin = await makeCoin(creator, { amount: 1_500_000_000n })
    BURN = await createLaunch(creator, BURNcoin, params({ coinsForSale: 1_000_000_000n, poolCoins: 500_000_000n, perPhoneCap: 1_000_000_000n, windowStart: BigInt(now - 2), windowEnd: BigInt(now + 75), minRaise: 1_000_000n, unsoldPolicy: 'Burn' }))

    FAILcoin = await makeCoin(creator, { amount: 1_500_000_000n })
    FAIL = await createLaunch(creator, FAILcoin, params({ coinsForSale: 1_000_000_000n, poolCoins: 500_000_000n, perPhoneCap: 1_000_000_000n, windowStart: BigInt(now - 2), windowEnd: BigInt(now + 75), minRaise: 50_000_000_000n }))

    const Bcoin = await makeCoin(creator, { amount: 2_250_000_000n })
    B = await createLaunch(creator, Bcoin, params({ ...base, windowEnd: BigInt(now + 3600) }))
    const Ucoin = await makeCoin(creator, { amount: 2_250_000_000n })
    U = await createLaunch(creator, Ucoin, params({ ...base, windowStart: BigInt(now + 3000), windowEnd: BigInt(now + 3600) }))
  })

  test('c) passes: valid Seeker and Judge passes commit; every forgery and replay is refused on chain', async () => {
    for (const n of ['p1', 'p2', 'p3', 'thief']) phones[n] = await funded(20)
    phones.p1.mint = L.newKeypair().address
    phones.p2.mint = L.newKeypair().address
    phones.p3.mint = judgeMint

    const r1 = await commitPass(phones.p1, M, phones.p1.mint, 1)
    results.cu.commit_with_pass = r1.cu
    results.size.commit_with_pass = r1.size
    await commitPass(phones.p2, M, phones.p2.mint, 10)

    // Second commit from the SAME SGT mint, even from a DIFFERENT wallet with its own valid pass.
    await L.expectFail(commitPass(phones.thief, M, phones.p1.mint, 10), /already in use/)
    await L.expectFail(commitPass(phones.p1, M, phones.p1.mint, 5), /already in use/)

    // Judge pass works once; the same code (same pseudo-mint) is refused the second time.
    await commitPass(phones.p3, M, judgeMint, 10, { judge: true })
    await L.expectFail(commitPass(phones.thief, M, judgeMint, 1, { judge: true }), /already in use/)
    // A judge-signed message can't be used as a Seeker pass (domain tag differs).
    const jmsg = L.passMessage({ judge: true, launch: M.launch, buyer: phones.thief.address, mint: L.newKeypair().address, expiry: (await rpc.clock()) + 300 })
    await L.expectFail(commitPass(phones.thief, M, L.newKeypair().address, 1, { judge: false, message: jmsg }), /PassWrongMessage/)

    const freshMint = () => L.newKeypair().address
    // Expired.
    await L.expectFail(commitPass(phones.thief, M, freshMint(), 1, { expiry: (await rpc.clock()) - 1 }), /PassExpired/)
    // Wrong signer.
    await L.expectFail(commitPass(phones.thief, M, freshMint(), 1, { signer: L.newKeypair() }), /PassWrongSigner/)
    // Cross-instruction offsets (index 0 = the Ed25519 ix itself, which the precompile accepts).
    await L.expectFail(commitPass(phones.thief, M, freshMint(), 1, { index: 0 }), /PassCrossInstruction/)
    // Pass for launch B replayed on launch M.
    const mB = freshMint()
    const expB = (await rpc.clock()) + 300
    const msgB = L.passMessage({ judge: false, launch: B.launch, buyer: phones.thief.address, mint: mB, expiry: expB })
    await L.expectFail(commitPass(phones.thief, M, mB, 1, { message: msgB, expiry: expB }), /PassWrongMessage/)
    // Pass for buyer p1 used by the thief.
    const mT = freshMint()
    const msgT = L.passMessage({ judge: false, launch: M.launch, buyer: phones.p1.address, mint: mT, expiry: expB })
    await L.expectFail(commitPass(phones.thief, M, mT, 1, { message: msgT, expiry: expB }), /PassWrongMessage/)
    // Missing Ed25519 instruction entirely.
    await L.expectFail(rpc.send([L.ixCommitWithPass(phones.thief.address, M.launch, M.solVault, freshMint(), 1, expB, false)], phones.thief), /PassMissing/)
    // Before window_start.
    await L.expectFail(commitPass(phones.thief, U, freshMint(), 1), /WindowNotOpen/)
    // Invalid level.
    await L.expectFail(commitPass(phones.thief, M, freshMint(), 11), /InvalidLevel/)

    // Commits for the other launches.
    const q1 = await funded(20)
    q1.mint = freshMint()
    await commitPass(q1, F, q1.mint, 5)
    phones.q1 = q1
    const q2 = await funded(20)
    q2.mint = freshMint()
    await commitPass(q2, BURN, q2.mint, 5)
    const q3 = await funded(20)
    q3.mint = freshMint()
    await commitPass(q3, FAIL, q3.mint, 1)
    phones.q3 = q3

    // close_window before the window ends is refused.
    await L.expectFail(rpc.send([L.ixCloseWindow(M.launch)], phones.thief), /WindowNotEnded/)
    // fail_stuck_launch only applies to a Closed launch: refused while Live.
    await L.expectFail(rpc.send([L.ixFailStuckLaunch(M.launch)], phones.thief), /WrongState/)
  })

  test('g) commit_direct with a REAL Seeker Genesis Token (frozen, owner set to the test buyer)', async () => {
    await rpc.airdrop(sgtBuyer.address, 10)
    const r = await rpc.send([L.ixCommitDirect(sgtBuyer.address, B.launch, B.solVault, SGT_MINT, SGT_TOKEN_ACCOUNT, 10)], sgtBuyer)
    results.cu.commit_direct = r.cu
    await L.expectFail(rpc.send([L.ixCommitDirect(sgtBuyer.address, B.launch, B.solVault, SGT_MINT, SGT_TOKEN_ACCOUNT, 1)], sgtBuyer), /already in use/)
    // The SGT's commit record blocks a pass-based commit with the same mint too.
    await L.expectFail(commitPass(phones.thief, B, SGT_MINT, 1), /already in use/)
  })

  test('d) oversubscribed: close_window computes the exact equal split', async () => {
    await rpc.waitUntilClock(Number(M.p.windowEnd) + 1)
    await L.expectFail(commitPass(phones.thief, M, L.newKeypair().address, 1), /WindowNotOpen/)
    const stranger = await funded(1)
    const r = await rpc.send([L.ixCloseWindow(M.launch)], stranger) // permissionless
    results.cu.close_window = r.cu
    await L.expectFail(rpc.send([L.ixCloseWindow(M.launch)], stranger), /WrongState/)
    const s = await launchState(M.launch)
    assert.equal(s.state, 'Closed')
    // fail_stuck_launch is refused inside the 3-day grace period, and the launch stays Closed.
    await L.expectFail(rpc.send([L.ixFailStuckLaunch(M.launch)], stranger), /WindowNotEnded/)
    assert.equal((await launchState(M.launch)).state, 'Closed')
    // Commits 100 + 1000 + 1000 coins (x1e6 base) against 1500 for sale: C* = (1500 - 100) / 2 = 700.
    assert.equal(s.capStar, 700_000_000n)
    assert.equal(s.allocated, 1_500_000_000n)
    assert.equal(s.leftover, 0n)
    assert.equal(s.raised, 1_500_000_000n) // 0.1 + 0.7 + 0.7 SOL
    assert.equal(s.poolSol, 750_000_000n)
    assert.equal(s.creatorSol, 750_000_000n)
    assert.equal(s.poolCoins, 750_000_000n) // matched to pool SOL at the sale price
    assert.equal(s.unsold, 0n)
    for (const l of [F, BURN, FAIL]) await rpc.send([L.ixCloseWindow(l.launch)], stranger)
  })

  test('d) dust griefing + REAL Raydium CPMM open_pool + LP burn: pool at the exact sale price', async () => {
    // Anyone donates 1 base unit to pool_payer's coin ATA before open_pool.
    await rpc.send(
      [
        L.ataCreate(creator.address, M.poolPayer, Mcoin.mint, L.TOKEN),
        L.transferChecked(L.ataOf(creator.address, Mcoin.mint, L.TOKEN), Mcoin.mint, L.ataOf(M.poolPayer, Mcoin.mint, L.TOKEN), creator.address, 1n, 6, L.TOKEN),
      ],
      creator,
    )
    const cranker = await funded(1)
    const op = L.ixOpenPool(cranker.address, creator.address, Mcoin.mint, L.TOKEN, M)
    assert.equal(op.wsolFirst, false, 'main coin was grinded below WSOL')
    let res
    try {
      res = await rpc.send([L.computeLimit(1_400_000), op.ix], cranker)
    } catch (e) {
      const roles = op.ix.keys.map((k, i) => `${op.names[i]}=${k.address}${k.writable ? ' (w)' : ''}`)
      console.log(['open_pool keys:', ...roles, 'logs:', ...(e.logs ?? [])].join('\n'))
      throw e
    }
    results.cu.open_pool = res.cu
    results.size.open_pool_legacy = res.size
    results.openPoolAccounts = op.ix.keys.length

    const s = await launchState(M.launch)
    assert.equal(s.state, 'PoolOpen')
    const poolState = await rpc.account(M.poolState)
    assert.equal(poolState.owner, L.CPMM, 'pool_state now belongs to Raydium CPMM')
    assert.equal(await rpc.tokenAmount(op.raydium.wsolVault), 750_000_000n, 'WSOL reserve = pool SOL')
    assert.equal(await rpc.tokenAmount(op.raydium.coinVault), 750_000_000n, 'coin reserve = pool coins')
    // Price check: 750,000,000 lamports / 750,000,000 base units = 1 lamport per base unit = the sale price.
    assert.equal(s.lpBurn, 750_000_000n - 100n, 'burned LP = isqrt(sol * coins) - 100 locked by Raydium')
    assert.equal(await rpc.mintSupply(op.raydium.lpMint), 0n, 'every minted LP token was burned')
    assert.equal(await rpc.tokenAmount(L.ataOf(M.poolPayer, Mcoin.mint, L.TOKEN)), 1n, 'donated dust stays; open_pool still succeeded')
    assert.equal(await rpc.account(L.ataOf(M.poolPayer, L.NATIVE_MINT, L.TOKEN)), null, 'WSOL helper ATA closed')
    await L.expectFail(rpc.send([L.computeLimit(1_400_000), op.ix], cranker), /WrongState/)
  })

  test('d) claim_excess_refund exact once; claim vests 50% at open then the rest; close_commit only when settled', async () => {
    const p3 = phones.p3
    const before = await rpc.lamports(p3.address)
    const r = await rpc.send([L.ixClaimExcessRefund(p3.address, M.launch, M.solVault, judgeMint)], p3)
    results.cu.claim_excess_refund = r.cu
    assert.equal((await rpc.lamports(p3.address)) - before, 300_000_000n - 5000n, 'refund = 1 SOL deposit - 0.7 SOL cost (minus the tx fee)')
    await L.expectFail(rpc.send([L.ixClaimExcessRefund(p3.address, M.launch, M.solVault, judgeMint)], p3), /AlreadyClaimed/)

    const p2 = phones.p2
    await L.expectFail(rpc.send([L.ixCloseCommit(p2.address, M.launch, p2.mint)], p2), /CommitNotSettled/)
    const c1 = await rpc.send([L.ixClaim(p2.address, M.launch, M, p2.mint, Mcoin.mint, L.TOKEN)], p2)
    results.cu.claim = c1.cu
    const got1 = await rpc.tokenAmount(L.ataOf(p2.address, Mcoin.mint, L.TOKEN))
    assert.ok(got1 >= 350_000_000n && got1 < 700_000_000n, `first claim ${got1} is 50% at open plus elapsed vesting`)
    await rpc.sleep(5000)
    await rpc.send([L.ixClaim(p2.address, M.launch, M, p2.mint, Mcoin.mint, L.TOKEN)], p2)
    assert.equal(await rpc.tokenAmount(L.ataOf(p2.address, Mcoin.mint, L.TOKEN)), 700_000_000n, 'fully vested = the equal share')
    await L.expectFail(rpc.send([L.ixClaim(p2.address, M.launch, M, p2.mint, Mcoin.mint, L.TOKEN)], p2), /NothingToClaim/)

    const rec = L.commitPda(M.launch, p2.mint)
    const recLamports = await rpc.lamports(rec)
    const b2 = await rpc.lamports(p2.address)
    await rpc.send([L.ixCloseCommit(p2.address, M.launch, p2.mint)], p2)
    assert.equal(await rpc.account(rec), null)
    assert.equal((await rpc.lamports(p2.address)) - b2, recLamports - 5000n, 'commit record rent returned')
    // p1 (level 1, fully served): claim its 100 coins, nothing to refund.
    await rpc.sleep(500)
    await rpc.send([L.ixClaim(phones.p1.address, M.launch, M, phones.p1.mint, Mcoin.mint, L.TOKEN)], phones.p1)
    await rpc.send([L.ixClaim(p3.address, M.launch, M, judgeMint, Mcoin.mint, L.TOKEN)], p3)
  })

  test('d) claim_creator_proceeds pays exactly the creator share + leftover reserve, once; buyers stay solvent', async () => {
    const rentMin = await rpc.rentExempt(0)
    assert.equal(await rpc.lamports(M.solVault), rentMin + 750_000_000n, 'vault = rent + creator share (all refunds paid)')
    const leftover = await rpc.lamports(M.poolPayer)
    const before = await rpc.lamports(creator.address)
    await rpc.send([L.ixClaimCreatorProceeds(creator.address, M)], creator)
    assert.equal((await rpc.lamports(creator.address)) - before, 750_000_000n + leftover - 5000n)
    assert.equal(await rpc.lamports(M.solVault), rentMin, 'SOL vault left rent-exempt and empty of buyer funds')
    results.poolReserveLeftover = leftover
    await L.expectFail(rpc.send([L.ixClaimCreatorProceeds(creator.address, M)], creator), /AlreadyClaimed/)
  })

  test('e) undersubscribed ReturnToCreator with the creator ATA CLOSED: pool still opens at the sale price (Token-2022 coin, WSOL-first order)', async () => {
    const ata = L.ataOf(creator.address, Fcoin.mint, L.TOKEN_2022)
    assert.equal(await rpc.tokenAmount(ata), 0n)
    await rpc.send([L.closeAccount(ata, creator.address, creator.address, L.TOKEN_2022)], creator)
    assert.equal(await rpc.account(ata), null)
    const s0 = await launchState(F.launch)
    assert.equal(s0.state, 'Closed')
    // One phone at level 5: 500 coins sold, raise 0.5 SOL; pool gets 0.25 SOL + 250 coins; unsold = 250 reserve + 500 unsold sale.
    assert.equal(s0.raised, 500_000_000n)
    assert.equal(s0.poolCoins, 250_000_000n)
    assert.equal(s0.unsold, 750_000_000n)
    const cranker = await funded(1)
    const op = L.ixOpenPool(cranker.address, creator.address, Fcoin.mint, L.TOKEN_2022, F)
    assert.equal(op.wsolFirst, true, 'Token-2022 coin was grinded above WSOL')
    const res = await rpc.send([L.computeLimit(1_400_000), op.ix], cranker)
    results.cu.open_pool_t22_return = res.cu
    assert.equal(await rpc.tokenAmount(ata), 750_000_000n, 'unsold coins returned to a recreated creator ATA')
    assert.equal(await rpc.tokenAmount(op.raydium.wsolVault), 250_000_000n)
    assert.equal(await rpc.tokenAmount(op.raydium.coinVault), 250_000_000n)
    assert.equal((await rpc.account(M.poolState)).owner, L.CPMM)
  })

  test('e) undersubscribed Burn policy burns exactly the unsold coins', async () => {
    const s0 = await launchState(BURN.launch)
    const supplyBefore = await rpc.mintSupply(BURNcoin.mint)
    const cranker = await funded(1)
    const op = L.ixOpenPool(cranker.address, creator.address, BURNcoin.mint, L.TOKEN, BURN)
    await rpc.send([L.computeLimit(1_400_000), op.ix], cranker)
    assert.equal(supplyBefore - (await rpc.mintSupply(BURNcoin.mint)), s0.unsold)
    assert.equal(s0.unsold, 750_000_000n)
  })

  test('f) failed raise: full refunds, creator reclaims coins + reserve (ATA closed), cannot touch buyer SOL', async () => {
    const s = await launchState(FAIL.launch)
    assert.equal(s.state, 'Failed')
    const q3 = phones.q3
    await L.expectFail(rpc.send([L.ixClaimCreatorProceeds(creator.address, FAIL)], creator), /WrongState/)
    const before = await rpc.lamports(q3.address)
    await rpc.send([L.ixRefund(q3.address, FAIL.launch, FAIL.solVault, q3.mint)], q3)
    assert.equal((await rpc.lamports(q3.address)) - before, 100_000_000n - 5000n, '100% of the 0.1 SOL deposit')
    await L.expectFail(rpc.send([L.ixRefund(q3.address, FAIL.launch, FAIL.solVault, q3.mint)], q3), /AlreadyClaimed/)

    const ata = L.ataOf(creator.address, FAILcoin.mint, L.TOKEN)
    await rpc.send([L.closeAccount(ata, creator.address, creator.address, L.TOKEN)], creator)
    const reserve = await rpc.lamports(FAIL.poolPayer)
    const cBefore = await rpc.lamports(creator.address)
    await rpc.send([L.ixReclaimFailed(creator.address, FAIL, FAILcoin.mint, L.TOKEN)], creator)
    assert.equal(await rpc.tokenAmount(ata), 1_500_000_000n, 'every coin back, ATA recreated')
    assert.equal(await rpc.lamports(FAIL.poolPayer), 0n)
    const cDelta = (await rpc.lamports(creator.address)) - cBefore
    assert.ok(cDelta > reserve - 3_000_000n && cDelta <= reserve, 'reserve back, minus fee and the ATA rent the creator paid')
    assert.equal(await rpc.lamports(FAIL.solVault), await rpc.rentExempt(0), 'buyer SOL fully refunded; nothing for the creator')
    await L.expectFail(rpc.send([L.ixReclaimFailed(creator.address, FAIL, FAILcoin.mint, L.TOKEN)], creator), /AlreadyClaimed/)
  })

  test('report: compute units and transaction sizes', () => {
    console.log('\n=== STIRPS VALIDATOR REPORT ===')
    console.log(JSON.stringify(results, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2))
  })
}

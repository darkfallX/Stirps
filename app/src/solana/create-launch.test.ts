import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  AccountRole,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  address,
} from '@solana/kit'
import {
  buildCreateLaunchIx,
  buildNewTokenLaunchIxs,
  checkLaunchMintClient,
  coinNameErrors,
  CREATE_LAUNCH_DISCRIMINATOR,
  deriveLaunchParams,
  fetchMintForLaunch,
  encodeLaunchParams,
  type LaunchInput,
  type LaunchParams,
  mintSeed,
  newCoinMintAddress,
  newMintFinalSpace,
  POOL_RESERVE_LAMPORTS,
  priceFraction,
  TOKEN_METADATA_DISC,
} from './create-launch.ts'
import { TOKEN_2022_PROGRAM } from './stirps.ts'

const IDL = JSON.parse(readFileSync(new URL('../../../anchor/idl/stirps.devnet.json', import.meta.url), 'utf8'))
const L = await import(new URL('../../../anchor/tests/integration/lib.mjs', import.meta.url).href)
const P = L.STIRPS as string
const creator = L.keypairFromSeed(new Uint8Array(32).fill(7)).address as string
const COIN = 1_000_000n
const flat = (i: Instruction) => ({
  programId: i.programAddress as string,
  keys: (i.accounts ?? []).map((m) => ({
    address: m.address as string,
    signer: m.role >= AccountRole.READONLY_SIGNER,
    writable: m.role === AccountRole.WRITABLE || m.role === AccountRole.WRITABLE_SIGNER,
  })),
  data: Buffer.from(i.data ?? []).toString('hex'),
})
const flatLib = (i: { programId: string; keys: unknown[]; data: Buffer }) => ({
  programId: i.programId,
  keys: i.keys,
  data: Buffer.from(i.data).toString('hex'),
})

const ROOT_INPUT: LaunchInput = {
  launchId: 1n,
  coinsForSaleWhole: '10000',
  perPhoneCapWhole: '1000',
  priceSolPerCoin: '0.0001',
  decimals: 6,
  windowStartSec: 1_900_000_000n,
  windowEndSec: 1_900_000_000n + 72n * 3600n,
  minRaiseSol: '0.05',
  poolShareBps: 8000,
  tgeUnlockBps: 5000,
  vestingDurationSecs: 7n * 86_400n,
  unsoldPolicy: 'ReturnToCreator',
}
const NOW = 1_899_999_000n

test('ROOT inputs give exactly the integers the seed script used', () => {
  const d = deriveLaunchParams(ROOT_INPUT, NOW)
  assert.deepEqual(d.errors, {})
  assert.deepEqual(d.params, {
    launchId: 1n,
    coinsForSale: 10_000n * COIN,
    poolCoins: 8_000n * COIN,
    priceNum: 1n,
    priceDen: 10n,
    perPhoneCap: 1_000n * COIN,
    windowStart: 1_900_000_000n,
    windowEnd: 1_900_000_000n + 72n * 3600n,
    minRaiseLamports: 50_000_000n,
    poolShareBps: 8000,
    tgeUnlockBps: 5000,
    vestingDurationSecs: 604_800n,
    unsoldPolicy: 'ReturnToCreator',
    poolReserveLamports: POOL_RESERVE_LAMPORTS,
  })
  assert.equal(d.maxRaiseLamports, 1_000_000_000n, '10,000 coins at 0.0001 SOL = 1 SOL')
  assert.equal(d.maxSharePerPhonePct, 10)
  assert.equal(d.levelStep, 100n * COIN)
})

test('price fractions are exact and reduced', () => {
  assert.deepEqual(priceFraction('0.0001', 6), { num: 1n, den: 10n })
  assert.deepEqual(priceFraction('1', 9), { num: 1n, den: 1n })
  assert.deepEqual(priceFraction('0.000000003', 0), { num: 3n, den: 1n })
  assert.deepEqual(priceFraction('0.0000007', 6), { num: 7n, den: 10_000n })
  assert.equal(priceFraction('0', 6), null)
  assert.equal(priceFraction('-1', 6), null)
  assert.equal(priceFraction('1e-4', 6), null)
})

test('every program rule becomes a plain field error before anything is signed', () => {
  const e = (over: Partial<LaunchInput>, now = NOW) => deriveLaunchParams({ ...ROOT_INPUT, ...over }, now).errors
  assert.match(e({ perPhoneCapWhole: '0.000001' }).perPhoneCap ?? '', /10 equal levels/)
  assert.match(e({ perPhoneCapWhole: '20000' }).perPhoneCap ?? '', /whole sale/)
  assert.match(e({ priceSolPerCoin: '0.0000007', perPhoneCapWhole: '0.00001' }).price ?? '', /whole number of lamports/)
  assert.match(e({ priceSolPerCoin: '0' }).price ?? '', /above 0/)
  assert.match(e({ coinsForSaleWhole: '1.0000001' }).coinsForSale ?? '', /decimals/)
  assert.match(e({ windowEndSec: ROOT_INPUT.windowStartSec }).window ?? '', /after it starts/)
  assert.match(e({}, 2_000_000_000n).window ?? '', /future/)
  assert.match(e({ minRaiseSol: '1.5' }).minRaise ?? '', /most this sale can raise/)
  assert.match(e({ poolShareBps: 0 }).poolShare ?? '', /0.01%/)
  assert.match(e({ tgeUnlockBps: 10_001 }).unlock ?? '', /0% to 100%/)
  assert.match(e({ decimals: 10 }).decimals ?? '', /0 to 9/)
  assert.equal(
    deriveLaunchParams({ ...ROOT_INPUT, minRaiseSol: '1' }, NOW).params?.minRaiseLamports,
    1_000_000_000n,
    'the maximum raise itself is allowed',
  )
  assert.equal(deriveLaunchParams({ ...ROOT_INPUT, priceSolPerCoin: 'abc' }, NOW).params, null)
})

test('create_launch matches the IDL and the validator suite byte for byte', async () => {
  const spec = IDL.instructions.find((x: { name: string }) => x.name === 'create_launch')
  assert.deepEqual([...CREATE_LAUNCH_DISCRIMINATOR], spec.discriminator)
  for (const [mint, tp] of [
    ['ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', L.TOKEN],
    ['11111111111111111111111111111112', L.TOKEN_2022],
  ]) {
    for (const policy of ['ReturnToCreator', 'Burn'] as const) {
      const p = deriveLaunchParams({ ...ROOT_INPUT, launchId: 42n, unsoldPolicy: policy }, NOW).params as LaunchParams
      const ix = await buildCreateLaunchIx({ programId: P, creator, coinMint: mint, coinTokenProgram: tp, params: p })
      const lib = L.ixCreateLaunch(creator, mint, tp, {
        launchId: p.launchId,
        coinsForSale: p.coinsForSale,
        poolCoins: p.poolCoins,
        priceNum: p.priceNum,
        priceDen: p.priceDen,
        perPhoneCap: p.perPhoneCap,
        windowStart: p.windowStart,
        windowEnd: p.windowEnd,
        minRaise: p.minRaiseLamports,
        poolShareBps: p.poolShareBps,
        tgeBps: p.tgeUnlockBps,
        vestingSecs: p.vestingDurationSecs,
        unsoldPolicy: policy,
        poolReserve: p.poolReserveLamports,
      })
      assert.deepEqual(flat(ix), flatLib(lib))
      const keys = flat(ix).keys
      assert.equal(keys.length, spec.accounts.length)
      spec.accounts.forEach((a: { name: string; writable?: boolean; signer?: boolean }, k: number) => {
        assert.equal(keys[k]?.writable, !!a.writable, a.name)
        assert.equal(keys[k]?.signer, !!a.signer, a.name)
      })
    }
  }
  assert.equal(encodeLaunchParams(deriveLaunchParams(ROOT_INPUT, NOW).params as LaunchParams).length, 93)
})

// ---------------------------------------------------------------- mint check: every case of stirps-core mint.rs

function classic(mintAuth: boolean, freezeAuth: boolean) {
  const d = new Uint8Array(82)
  if (mintAuth) d[0] = 1
  new DataView(d.buffer).setBigUint64(36, 1_000_000n, true)
  d[44] = 6
  d[45] = 1
  if (freezeAuth) d[46] = 1
  return d
}
function t22(exts: [number, number][]) {
  const out = [...classic(false, false), ...new Array(165 - 82).fill(0), 1]
  for (const [t, l] of exts) out.push(t & 0xff, t >> 8, l & 0xff, l >> 8, ...new Array(l).fill(7))
  return Uint8Array.from(out)
}
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'

test('mint check mirrors check_launch_mint (all mint.rs cases)', () => {
  assert.equal(checkLaunchMintClient(classic(false, false), TOKEN).error, null)
  assert.equal(checkLaunchMintClient(classic(false, false), TOKEN_2022_PROGRAM).error, null)
  assert.equal(checkLaunchMintClient(classic(true, false), TOKEN).error, 'HasMintAuthority')
  assert.equal(checkLaunchMintClient(classic(false, true), TOKEN).error, 'HasFreezeAuthority')
  const uninit = classic(false, false)
  uninit[45] = 0
  assert.equal(checkLaunchMintClient(uninit, TOKEN).error, 'NotInitialized')
  assert.equal(
    checkLaunchMintClient(
      t22([
        [18, 64],
        [19, 90],
      ]),
      TOKEN_2022_PROGRAM,
    ).error,
    null,
  )
  assert.equal(checkLaunchMintClient(t22([]), TOKEN_2022_PROGRAM).error, null)
  for (const t of [1, 3, 6, 9, 12, 14, 21, 25, 26])
    assert.equal(
      checkLaunchMintClient(
        t22([
          [18, 64],
          [t, 32],
        ]),
        TOKEN_2022_PROGRAM,
      ).error,
      'ExtensionNotAllowed',
      `type ${t}`,
    )
  assert.equal(checkLaunchMintClient(t22([[18, 64]]), TOKEN).error, 'NotAMint')
  const bad = t22([[18, 64]]).slice(0, -10)
  assert.equal(checkLaunchMintClient(bad, TOKEN_2022_PROGRAM).error, 'Malformed')
  assert.equal(checkLaunchMintClient(new Uint8Array(40), TOKEN_2022_PROGRAM).error, 'NotAMint')
  assert.equal(
    checkLaunchMintClient(classic(false, false), '11111111111111111111111111111111').error,
    'NotAMint',
    'not owned by a token program',
  )
})

test('mint check: each line on its own for the UI, plus decimals and supply', () => {
  const c = checkLaunchMintClient(classic(true, true), TOKEN)
  assert.deepEqual(
    [c.fixedSupply, c.noFreezeAuthority, c.safeExtensions, c.decimals, c.supply],
    [false, false, true, 6, 1_000_000n],
  )
  assert.equal(
    checkLaunchMintClient(
      t22([
        [18, 64],
        [12, 32],
      ]),
      TOKEN_2022_PROGRAM,
    ).safeExtensions,
    false,
  )
})

test('the real SGT mint (Token-2022 group member) is refused, as the program would', () => {
  const hex = readFileSync(
    new URL('../../../crates/stirps-core/tests/fixtures/sgt_mint.hex', import.meta.url),
    'utf8',
  ).trim()
  const c = checkLaunchMintClient(Uint8Array.from(Buffer.from(hex, 'hex')), TOKEN_2022_PROGRAM)
  assert.notEqual(c.error, null)
  assert.equal(c.isMint, true)
})

// ---------------------------------------------------------------- Mode B: new coin

test('Token-2022 metadata discriminators are sha256 of their interface names', () => {
  const d = (n: string) => [...createHash('sha256').update(`spl_token_metadata_interface:${n}`).digest().subarray(0, 8)]
  assert.deepEqual([...TOKEN_METADATA_DISC.initialize], d('initialize_account'))
  assert.deepEqual([...TOKEN_METADATA_DISC.updateAuthority], d('update_the_authority'))
})

test('the new mint address is createWithSeed(creator, seed, Token-2022), computed independently', async () => {
  const id = 1_765_700_000_123n
  const seed = mintSeed(id)
  assert.ok(Buffer.byteLength(seed) <= 32)
  const want = L.b58enc(
    createHash('sha256')
      .update(Buffer.concat([Buffer.from(L.pk(creator)), Buffer.from(seed), Buffer.from(L.pk(TOKEN_2022_PROGRAM))]))
      .digest(),
  )
  assert.equal(await newCoinMintAddress(creator, id), want)
})

test('name and symbol rules', () => {
  assert.deepEqual(coinNameErrors('Stirps Root', 'ROOT'), {})
  assert.ok(coinNameErrors('', 'ROOT').name)
  assert.ok(coinNameErrors('x'.repeat(33), 'ROOT').name)
  assert.ok(coinNameErrors('Ok', 'root').symbol)
  assert.ok(coinNameErrors('Ok', 'TOOLONGSYMB').symbol)
})

async function newCoinTx(name: string, symbol: string) {
  const p = deriveLaunchParams({ ...ROOT_INPUT, launchId: 1_765_700_000_123n }, NOW).params as LaunchParams
  const { mint, instructions } = await buildNewTokenLaunchIxs({
    programId: P,
    creator,
    name,
    symbol,
    decimals: 6,
    params: p,
    mintRentLamports: 3_000_000n,
  })
  const msg = pipe(
    createTransactionMessage({ version: 'legacy' }),
    (m) => setTransactionMessageFeePayer(address(creator), m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N' as Blockhash, lastValidBlockHeight: 1n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
  )
  const tx = compileTransaction(msg)
  return { mint, instructions, tx, bytes: getTransactionEncoder().encode(tx).length, p }
}

test('new coin + create_launch fits one legacy transaction, signed by the wallet alone', async () => {
  const typical = await newCoinTx('Stirps Root', 'ROOT')
  const max = await newCoinTx('N'.repeat(32), 'S'.repeat(10))
  console.log(
    `new coin + create_launch: ${typical.bytes} bytes ("Stirps Root"/ROOT), ${max.bytes} bytes (32-char name, 10-char symbol); limit 1,232`,
  )
  assert.ok(max.bytes <= 1232, `${max.bytes} bytes`)
  assert.deepEqual(Object.keys(typical.tx.signatures), [creator], 'one signer: the creator wallet')
  assert.equal(typical.instructions.length, 9)
})

test('new coin instructions: seeded mint, no authorities left, exact supply, then create_launch', async () => {
  const { mint, instructions: ix, p } = await newCoinTx('Stirps Root', 'ROOT')
  const data = (i: number) => Buffer.from(ix[i]?.data ?? [])
  // CreateAccountWithSeed: index 3, base = creator, the seed, space 234, owner Token-2022.
  assert.equal(data(0).readUInt32LE(0), 3)
  assert.equal(L.b58enc(data(0).subarray(4, 36)), creator)
  const seedLen = Number(data(0).readBigUInt64LE(36))
  assert.equal(
    data(0)
      .subarray(44, 44 + seedLen)
      .toString(),
    mintSeed(p.launchId),
  )
  assert.equal(data(0).readBigUInt64LE(44 + seedLen + 8), 234n)
  assert.equal(L.b58enc(data(0).subarray(44 + seedLen + 16)), TOKEN_2022_PROGRAM)
  // MetadataPointer with no authority, InitializeMint2 with no freeze authority.
  assert.deepEqual([...data(1).subarray(0, 34)], [39, 0, ...new Array(32).fill(0)])
  assert.equal(L.b58enc(data(1).subarray(34)), mint)
  assert.equal(data(2)[0], 20)
  assert.equal(data(2)[1], 6)
  assert.equal(data(2)[34], 0, 'no freeze authority')
  // Metadata update authority set to None; mint authority revoked after minting exactly sale + pool.
  assert.deepEqual([...data(4).subarray(8)], new Array(32).fill(0))
  assert.equal(data(6)[0], 7)
  assert.equal(data(6).readBigUInt64LE(1), p.coinsForSale + p.poolCoins)
  assert.deepEqual([...data(7)], [6, 0, 0])
  assert.deepEqual([...data(8).subarray(0, 8)], [...CREATE_LAUNCH_DISCRIMINATOR])
  // Same metadata instruction layout as the seed script that ran on the validator.
  assert.equal(
    data(3).subarray(8).toString('hex'),
    Buffer.concat([L.u32(11), Buffer.from('Stirps Root'), L.u32(4), Buffer.from('ROOT'), L.u32(0)]).toString('hex'),
  )
  assert.equal(newMintFinalSpace('Stirps Root', 'ROOT'), 234 + 99)
})

test('fetchMintForLaunch: mint check plus the wallet balance from its ATA; null for an empty address', async () => {
  const mintBytes = t22([[18, 64]])
  const calls: string[] = []
  const f = (async (_u: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body)
    calls.push(method)
    const result =
      method === 'getAccountInfo'
        ? params[0] === 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
          ? { value: { data: [Buffer.from(mintBytes).toString('base64'), 'base64'], owner: TOKEN_2022_PROGRAM } }
          : { value: null }
        : { value: { amount: '18000000000', decimals: 6 } }
    return { ok: true, json: async () => ({ result }) }
  }) as unknown as typeof fetch
  const m = await fetchMintForLaunch(
    { rpcUrl: 'http://x', fetchImpl: f },
    'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    creator,
  )
  assert.equal(m?.check.error, null)
  assert.equal(m?.tokenProgram, TOKEN_2022_PROGRAM)
  assert.equal(m?.walletBalance, 18_000_000_000n)
  assert.deepEqual(calls, ['getAccountInfo', 'getTokenAccountBalance'])
  assert.equal(
    await fetchMintForLaunch({ rpcUrl: 'http://x', fetchImpl: f }, '11111111111111111111111111111112', creator),
    null,
  )
})

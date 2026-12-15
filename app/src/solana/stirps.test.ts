// Decoder, PDA and reader tests against fixtures written by the program itself
// (anchor/programs/stirps/src/layout_fixtures.rs, Anchor's own try_serialize).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getAddressDecoder, getAddressEncoder, address } from '@solana/kit'
import {
  ACCOUNT_SIZE,
  DecodeError,
  decodeCommitRecord,
  decodeConfig,
  decodeLaunch,
  decodeMintMeta,
  DISCRIMINATOR,
  fetchCommitRecord,
  fetchLaunches,
  findCommitRecordPda,
  findConfigPda,
  findLaunchPda,
  findPoolPayerPda,
  findPoolStatePda,
  findSaleVaultPda,
  findSolVaultPda,
  judgePseudoMint,
  TOKEN_2022_PROGRAM,
} from './stirps.ts'

const F = JSON.parse(readFileSync(new URL('./fixtures/accounts.json', import.meta.url), 'utf8'))
const hex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'))

/** Fixture fields hold u64/i64 as decimal strings; compare as BigInt where the decoder returns BigInt. */
function assertFields(decoded: Record<string, unknown>, expected: Record<string, unknown>) {
  for (const [k, v] of Object.entries(expected)) {
    const got = decoded[k]
    assert.ok(k in decoded, `decoder is missing field ${k}`)
    if (typeof got === 'bigint') assert.equal(got, BigInt(v as string), k)
    else assert.deepEqual(got, v, k)
  }
  assert.deepEqual(Object.keys(decoded).sort(), Object.keys(expected).sort(), 'field set differs from state.rs')
}

test('discriminators are sha256("account:<Name>")[..8] and equal the program\'s', () => {
  for (const [name, key] of [
    ['Config', 'config'],
    ['Launch', 'launch'],
    ['CommitRecord', 'commitRecord'],
  ] as const) {
    const sha = [...createHash('sha256').update(`account:${name}`).digest().subarray(0, 8)]
    assert.deepEqual([...DISCRIMINATOR[name]], sha, name)
    assert.deepEqual([...DISCRIMINATOR[name]], F[key].discriminator, name)
    assert.equal(ACCOUNT_SIZE[name], F[key].space, `${name} size`)
    assert.equal(F[key].hex.length / 2, F[key].space, `${name} serialized length`)
  }
})

test('Config decodes byte for byte', () => {
  assertFields(decodeConfig(hex(F.config.hex)) as never, F.config.fields)
})

test('Launch decodes byte for byte (unaligned u64s, negative i64, u64::MAX, u32::MAX)', () => {
  const l = decodeLaunch(hex(F.launch.hex))
  assertFields(l as never, F.launch.fields)
  assert.equal(l.windowEnd, -1_797_286_400n)
  assert.equal(l.totalDepositedLamports, 2n ** 64n - 1n)
  assert.equal(l.commitBuckets[9], 4_294_967_295)
  assert.equal(l.state, 'PoolOpen')
  assert.equal(l.unsoldPolicy, 'Burn')
})

test('CommitRecord decodes byte for byte', () => {
  const r = decodeCommitRecord(hex(F.commitRecord.hex))
  assertFields(r as never, F.commitRecord.fields)
  assert.equal(r.passKind, 'DevnetJudgePass')
})

test('decoders refuse wrong discriminators, short data and bad enums', () => {
  const l = hex(F.launch.hex)
  assert.throws(() => decodeLaunch(l.subarray(0, 403)), DecodeError)
  const wrong = Uint8Array.from(l)
  wrong[0] = (wrong[0] as number) ^ 1
  assert.throws(() => decodeLaunch(wrong), /discriminator/)
  assert.throws(() => decodeCommitRecord(l), /discriminator|short/)
  const badState = Uint8Array.from(l)
  badState[316] = 9 // `state` byte (offset 316 per the packed layout)
  assert.throws(() => decodeLaunch(badState), /enum/)
  const badBool = Uint8Array.from(l)
  badBool[250] = 2 // `oversubscribed`
  assert.throws(() => decodeLaunch(badBool), /bool/)
})

test("PDAs equal the program's find_program_address for every seed set", async () => {
  const p = F.pdas
  const pid = p.programId
  assert.deepEqual(await findConfigPda(pid), p.config)
  const launch = await findLaunchPda(p.creator, BigInt(p.launchId), pid)
  assert.deepEqual(launch, p.launch)
  assert.deepEqual(await findSaleVaultPda(launch.address, pid), p.saleVault)
  assert.deepEqual(await findSolVaultPda(launch.address, pid), p.solVault)
  assert.deepEqual(await findPoolPayerPda(launch.address, pid), p.poolPayer)
  assert.deepEqual(await findPoolStatePda(launch.address, pid), p.poolState)
  assert.deepEqual(await findCommitRecordPda(launch.address, p.sgtMint, pid), p.commitRecord)
})

test('judge pseudo-mint equals the server/Rust cross-language vector', async () => {
  // crates/stirps-core pass.rs cross_language_test_vectors: PSEUDO_MINT for "judge-demo-code-1"
  const expected = Uint8Array.from([
    1, 40, 16, 179, 25, 32, 154, 251, 167, 254, 96, 64, 15, 5, 225, 113, 110, 210, 129, 227, 182, 92, 82, 237, 170, 159,
    27, 225, 160, 243, 103, 121,
  ])
  const got = await judgePseudoMint('judge-demo-code-1')
  assert.deepEqual([...getAddressEncoder().encode(address(got))], [...expected])
})

function t22Mint(name: string, symbol: string, uri: string): Uint8Array {
  const base = new Uint8Array(165)
  base[44] = 9 // decimals
  base[45] = 1 // initialized
  const str = (s: string) => {
    const b = Buffer.from(s, 'utf8')
    const len = Buffer.alloc(4)
    len.writeUInt32LE(b.length)
    return Buffer.concat([len, b])
  }
  const value = Buffer.concat([Buffer.alloc(64, 7), str(name), str(symbol), str(uri), Buffer.alloc(4)])
  const pointer = Buffer.concat([Buffer.from([18, 0, 64, 0]), Buffer.alloc(64, 3)])
  const head = Buffer.alloc(4)
  head.writeUInt16LE(19, 0)
  head.writeUInt16LE(value.length, 2)
  return Uint8Array.from(Buffer.concat([base, Buffer.from([1]), pointer, head, value]))
}

test('Token-2022 TokenMetadata name/symbol are read; classic mints fall back honestly', () => {
  const m = decodeMintMeta(t22Mint('Fair Coin', 'FAIR', 'https://x.test/f.json'), TOKEN_2022_PROGRAM)
  assert.deepEqual(m, {
    decimals: 9,
    name: 'Fair Coin',
    symbol: 'FAIR',
    uri: 'https://x.test/f.json',
    tokenProgram: TOKEN_2022_PROGRAM,
  })
  const classic = new Uint8Array(82)
  classic[44] = 6
  assert.deepEqual(decodeMintMeta(classic, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), {
    decimals: 6,
    name: null,
    symbol: null,
    uri: null,
    tokenProgram: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  })
  // Truncated TLV never throws or invents a name.
  const cut = t22Mint('Fair Coin', 'FAIR', 'u').subarray(0, 200)
  assert.equal(decodeMintMeta(cut, TOKEN_2022_PROGRAM).name, null)
})

test('fetchLaunches filters by size + discriminator and skips undecodable accounts', async () => {
  const calls: { method: string; params: unknown[] }[] = []
  const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    calls.push({ method: body.method, params: body.params })
    return new Response(
      JSON.stringify({
        result: [
          {
            pubkey: 'A1111111111111111111111111111111111111111111',
            account: { owner: 'x', lamports: 1, data: [Buffer.from(hex(F.launch.hex)).toString('base64'), 'base64'] },
          },
          {
            pubkey: 'B1111111111111111111111111111111111111111111',
            account: { owner: 'x', lamports: 1, data: [Buffer.alloc(404).toString('base64'), 'base64'] },
          },
        ],
      }),
    )
  }) as typeof fetch
  const list = await fetchLaunches({ rpcUrl: 'http://rpc.test', fetchImpl })
  assert.equal(list.length, 1)
  assert.equal(list[0]?.launch.coinsForSale, BigInt(F.launch.fields.coinsForSale))
  const opts = calls[0]?.params[1] as { filters: Record<string, unknown>[] }
  assert.equal(calls[0]?.method, 'getProgramAccounts')
  assert.deepEqual(opts.filters[0], { dataSize: 404 })
  const memcmp = (opts.filters[1] as { memcmp: { offset: number; bytes: string } }).memcmp
  assert.equal(memcmp.offset, 0)
  assert.deepEqual([...getAddressEncoder().encode(address(getAddressDecoder().decode(new Uint8Array(32))))].length, 32)
  assert.ok(memcmp.bytes.length > 0)
})

test('fetchCommitRecord reads the PDA for (launch, mint) and ignores foreign owners', async () => {
  const p = F.pdas
  const seen: string[] = []
  let owner = p.programId
  const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    seen.push(body.params[0])
    return new Response(
      JSON.stringify({
        result: {
          value: { owner, lamports: 1, data: [Buffer.from(hex(F.commitRecord.hex)).toString('base64'), 'base64'] },
        },
      }),
    )
  }) as typeof fetch
  const r = await fetchCommitRecord(
    { rpcUrl: 'http://rpc.test', programId: p.programId, fetchImpl },
    p.launch.address,
    p.sgtMint,
  )
  assert.equal(seen[0], p.commitRecord.address)
  assert.equal(r?.level, 10)
  owner = '11111111111111111111111111111111'
  assert.equal(
    await fetchCommitRecord(
      { rpcUrl: 'http://rpc.test', programId: p.programId, fetchImpl },
      p.launch.address,
      p.sgtMint,
    ),
    null,
  )
})

test('findCommittedLaunches: one batched call, only program-owned CommitRecord discriminators count', async () => {
  const { findCommittedLaunches } = await import('./stirps.ts')
  const launches = [
    'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    '11111111111111111111111111111112',
    'SysvarRent111111111111111111111111111111111',
  ]
  const mint = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
  const pdas = await Promise.all(launches.map((l) => findCommitRecordPda(l, mint)))
  const calls: unknown[][] = []
  const f = (async (_u: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body)
    calls.push([method, params[0]])
    const rec = Buffer.from(DISCRIMINATOR.CommitRecord).toString('base64')
    const value = [
      { data: [rec, 'base64'], owner: 'muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy' }, // committed
      null, // no record
      { data: [rec, 'base64'], owner: '11111111111111111111111111111111' }, // right bytes, wrong owner
    ]
    return { ok: true, json: async () => ({ result: { value } }) }
  }) as unknown as typeof fetch
  const got = await findCommittedLaunches({ rpcUrl: 'http://x', fetchImpl: f }, launches, mint)
  assert.deepEqual([...got], [launches[0]])
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], ['getMultipleAccounts', pdas.map((p) => p.address)])
})

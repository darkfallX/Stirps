// .skr Seeker ID against REAL mainnet bytes (crates/stirps-core/tests/fixtures/skr_*.hex,
// fetched with getAccountInfo; see skr.meta.json).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { decodePubkey } from '../src/base58.ts';
import { ANS_PROGRAM, decodeMainDomain, decodeNameRecordHeader, findSkrName, mainDomainAddress, TLD_HOUSE_PROGRAM } from '../src/skr.ts';
import type { RpcCall } from '../src/sgt.ts';
import { FIXTURES, fixture } from './helpers.ts';

const META = JSON.parse(readFileSync(resolve(FIXTURES, 'skr.meta.json'), 'utf8')) as { mainDomain: string; wallet: string; nameAccount: string; name: string };
const MD = fixture('skr_main_domain');
const NR = fixture('skr_name_record');
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

function rpcWith(accounts: Record<string, { data: Uint8Array; owner: string }>, calls: string[] = []): RpcCall {
  return async (method, params) => {
    calls.push(method);
    assert.equal(method, 'getAccountInfo', 'only getAccountInfo, never getProgramAccounts');
    const a = accounts[params[0] as string];
    return { value: a ? { data: [b64(a.data), 'base64'], owner: a.owner } : null };
  };
}
const real = () => ({ [META.mainDomain]: { data: MD, owner: TLD_HOUSE_PROGRAM }, [META.nameAccount]: { data: NR, owner: ANS_PROGRAM } });

test('MainDomain PDA matches the real mainnet account address', () => {
  assert.equal(mainDomainAddress(META.wallet), META.mainDomain);
});

test('real MainDomain and name record decode', () => {
  const md = decodeMainDomain(MD);
  assert.deepEqual(md, { nameAccount: META.nameAccount, tld: '.skr', domain: META.name.replace(/\.skr$/, '') });
  assert.equal(decodeNameRecordHeader(NR)?.owner, META.wallet);
});

test('the real wallet resolves to its .skr name in exactly two getAccountInfo calls', async () => {
  const calls: string[] = [];
  assert.equal(await findSkrName(rpcWith(real(), calls), META.wallet), META.name);
  assert.deepEqual(calls, ['getAccountInfo', 'getAccountInfo']);
});

test('no MainDomain: null after one call', async () => {
  const calls: string[] = [];
  assert.equal(await findSkrName(rpcWith({}, calls), '11111111111111111111111111111112'), null);
  assert.equal(calls.length, 1);
});

test('a name that moved to another wallet is not shown', async () => {
  const moved = Uint8Array.from(NR);
  moved.set(decodePubkey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'), 40);
  assert.equal(await findSkrName(rpcWith({ ...real(), [META.nameAccount]: { data: moved, owner: ANS_PROGRAM } }), META.wallet), null);
});

test('an expired name is not shown; a future expiry is', async () => {
  const withExpiry = (sec: bigint) => {
    const d = Uint8Array.from(NR);
    new DataView(d.buffer).setBigUint64(104, sec, true);
    return rpcWith({ ...real(), [META.nameAccount]: { data: d, owner: ANS_PROGRAM } });
  };
  assert.equal(await findSkrName(withExpiry(1_000n), META.wallet, 2_000), null);
  assert.equal(await findSkrName(withExpiry(3_000n), META.wallet, 2_000), META.name);
});

test('another TLD, wrong owning programs, bad bytes or RPC failure: null, never a throw', async () => {
  const other = Uint8Array.from(MD);
  other.set(Buffer.from('.abc'), 44);
  assert.equal(await findSkrName(rpcWith({ ...real(), [META.mainDomain]: { data: other, owner: TLD_HOUSE_PROGRAM } }), META.wallet), null);
  assert.equal(await findSkrName(rpcWith({ ...real(), [META.mainDomain]: { data: MD, owner: ANS_PROGRAM } }), META.wallet), null);
  assert.equal(await findSkrName(rpcWith({ ...real(), [META.nameAccount]: { data: NR, owner: TLD_HOUSE_PROGRAM } }), META.wallet), null);
  assert.equal(decodeMainDomain(MD.slice(0, 30)), null);
  const badDisc = Uint8Array.from(MD);
  badDisc[0] = 0;
  assert.equal(decodeMainDomain(badDisc), null);
  const failing: RpcCall = async () => {
    throw new Error('RPC down');
  };
  assert.equal(await findSkrName(failing, META.wallet), null);
});

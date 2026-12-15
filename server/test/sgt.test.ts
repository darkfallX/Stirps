// SGT checks against REAL mainnet bytes (crates/stirps-core/tests/fixtures).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base58Decode, base58Encode, decodePubkey, isPubkey } from '../src/base58.ts';
import { SGT_GROUP, TOKEN_2022_PROGRAM, checkSgtMint, checkSgtTokenAccount, findSeekerGenesisTokens } from '../src/sgt.ts';
import { fixture, fixtureMeta, fixtureRpc, testWallet } from './helpers.ts';

const SGT_MINT = '5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj';
const PYUSD = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';

test('base58 round-trips real addresses and leading zeros', () => {
  for (const a of [SGT_MINT, SGT_GROUP, TOKEN_2022_PROGRAM, '11111111111111111111111111111111']) {
    assert.equal(base58Encode(base58Decode(a)), a);
    assert.equal(decodePubkey(a).length, 32);
  }
  assert.deepEqual([...base58Decode('1112')], [0, 0, 0, 1]);
  assert.equal(isPubkey('not-an-address'), false);
  assert.equal(isPubkey('0OIl'), false);
  assert.throws(() => decodePubkey('3yZe7d'));
});

test('real SGT mint passes with member #20', () => {
  const r = checkSgtMint(TOKEN_2022_PROGRAM, decodePubkey(SGT_MINT), fixture('sgt_mint'));
  assert.deepEqual(r, { ok: true, value: { memberNumber: 20n } });
});

test('group mint itself, PYUSD and wrong owner program fail', () => {
  assert.deepEqual(checkSgtMint(TOKEN_2022_PROGRAM, decodePubkey(SGT_GROUP), fixture('sgt_group_mint')), { ok: false, error: 'NotInSgtGroup' });
  assert.equal(checkSgtMint(TOKEN_2022_PROGRAM, decodePubkey(PYUSD), fixture('non_sgt_token2022_mint')).ok, false);
  assert.deepEqual(checkSgtMint('11111111111111111111111111111111', decodePubkey(SGT_MINT), fixture('sgt_mint')), { ok: false, error: 'NotToken2022' });
});

test('real SGT bytes presented under another mint address fail', () => {
  assert.deepEqual(checkSgtMint(TOKEN_2022_PROGRAM, new Uint8Array(32).fill(42), fixture('sgt_mint')), { ok: false, error: 'MemberMintMismatch' });
});

test('tampered group, metadata pointer and member mint fail', () => {
  const data = fixture('sgt_mint');
  const group = decodePubkey(SGT_GROUP);
  const hits: number[] = [];
  for (let i = 0; i + 32 <= data.length; i++) if (Buffer.from(data.subarray(i, i + 32)).equals(Buffer.from(group))) hits.push(i);
  assert.equal(hits.length, 2);
  const errs = hits
    .map((at) => {
      const t = Uint8Array.from(data);
      t[at] = (t[at] as number) ^ 0xff;
      const r = checkSgtMint(TOKEN_2022_PROGRAM, decodePubkey(SGT_MINT), t);
      return r.ok ? 'ok' : r.error;
    })
    .sort();
  assert.deepEqual(errs, ['NotInSgtGroup', 'WrongMetadataPointer']);

  // TokenGroupMember.mint, found by walking the TLV list.
  let at = 166;
  let memberAt = -1;
  while (at + 4 <= data.length) {
    const type = (data[at] as number) | ((data[at + 1] as number) << 8);
    const len = (data[at + 2] as number) | ((data[at + 3] as number) << 8);
    if (type === 0) break;
    if (type === 23) memberAt = at + 4;
    at += 4 + len;
  }
  assert.ok(memberAt > 0);
  const t = Uint8Array.from(data);
  t[memberAt] = (t[memberAt] as number) ^ 1;
  assert.deepEqual(checkSgtMint(TOKEN_2022_PROGRAM, decodePubkey(SGT_MINT), t), { ok: false, error: 'MemberMintMismatch' });
});

test('truncated mint fails', () => {
  const data = fixture('sgt_mint');
  for (const cut of [0, 82, 165, 166, 200]) assert.equal(checkSgtMint(TOKEN_2022_PROGRAM, decodePubkey(SGT_MINT), data.subarray(0, cut)).ok, false);
});

test('real FROZEN SGT token account passes; every rule is enforced', () => {
  const data = fixture('sgt_token_account');
  assert.equal(fixtureMeta('state'), 'frozen');
  const owner = decodePubkey(fixtureMeta('owner'));
  const mint = decodePubkey(SGT_MINT);
  assert.deepEqual(checkSgtTokenAccount(TOKEN_2022_PROGRAM, data, mint, owner), { ok: true, value: null });
  assert.deepEqual(checkSgtTokenAccount('11111111111111111111111111111111', data, mint, owner), { ok: false, error: 'NotToken2022' });
  assert.deepEqual(checkSgtTokenAccount(TOKEN_2022_PROGRAM, data, new Uint8Array(32).fill(1), owner), { ok: false, error: 'WrongMint' });
  assert.deepEqual(checkSgtTokenAccount(TOKEN_2022_PROGRAM, data, mint, new Uint8Array(32).fill(1)), { ok: false, error: 'WrongOwner' });
  const empty = Uint8Array.from(data);
  empty.fill(0, 64, 72);
  assert.deepEqual(checkSgtTokenAccount(TOKEN_2022_PROGRAM, empty, mint, owner), { ok: false, error: 'NotHeld' });
  const uninit = Uint8Array.from(data);
  uninit[108] = 0;
  assert.deepEqual(checkSgtTokenAccount(TOKEN_2022_PROGRAM, uninit, mint, owner), { ok: false, error: 'AccountNotInitialized' });
  const thawed = Uint8Array.from(data);
  thawed[108] = 1;
  assert.equal(checkSgtTokenAccount(TOKEN_2022_PROGRAM, thawed, mint, owner).ok, true);
  assert.deepEqual(checkSgtTokenAccount(TOKEN_2022_PROGRAM, fixture('sgt_mint'), mint, owner), { ok: false, error: 'NotATokenAccount' });
});

test('findSeekerGenesisTokens finds the real SGT and ignores other Token-2022 holdings', async () => {
  const w = testWallet();
  const { rpc } = fixtureRpc(w.raw);
  assert.deepEqual(await findSeekerGenesisTokens(rpc, w.address), [
    { mint: SGT_MINT, tokenAccount: 'BLJGXXKnNdZEaXTGqZaaNoZ1UkkbD1dXht8DjVz2eeZV', memberNumber: 20 },
  ]);
  const none = fixtureRpc(w.raw, { withSgt: false });
  assert.deepEqual(await findSeekerGenesisTokens(none.rpc, w.address), []);
  // Someone else's wallet holding the same token accounts gets nothing (owner check).
  assert.deepEqual(await findSeekerGenesisTokens(rpc, testWallet().address), []);
});

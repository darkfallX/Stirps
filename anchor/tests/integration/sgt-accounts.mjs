// Writes solana-test-validator --account files for the REAL mainnet SGT mint
// and its frozen Token-2022 account, with the account's owner bytes (32..64)
// set to the test buyer so commit_direct can be signed in a test.
import { readFileSync, writeFileSync } from 'node:fs'
import { b58dec, TOKEN_2022 } from './lib.mjs'

const [fixtures, buyer, out] = process.argv.slice(2)
const hex = (name) => Buffer.from(readFileSync(`${fixtures}/${name}.hex`, 'utf8').trim(), 'hex')

const mint = hex('sgt_mint')
const account = hex('sgt_token_account')
Buffer.from(b58dec(buyer)).copy(account, 32)
if (account[108] !== 2) throw new Error('expected the real SGT token account to be frozen')

const file = (pubkey, data) =>
  JSON.stringify({ pubkey, account: { lamports: 10_000_000, data: [data.toString('base64'), 'base64'], owner: TOKEN_2022, executable: false, rentEpoch: 0, space: data.length } })
writeFileSync(`${out}/sgt_mint.json`, file('5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj', mint))
writeFileSync(`${out}/sgt_token_account.json`, file('BLJGXXKnNdZEaXTGqZaaNoZ1UkkbD1dXht8DjVz2eeZV', account))
console.log(`SGT account files written (owner -> ${buyer}, state frozen)`)

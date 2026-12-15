// Runs the APP's own create-launch instructions (app/src/solana/create-launch.ts)
// on a local validator with the real Stirps program and Token-2022:
//   - new coin + create_launch in one transaction, signed by the creator only;
//   - an existing fixed-supply mint;
//   - a freeze-authority mint, refused by both the app's check and the program.
// Run in WSL with a validator on :8899 (see prove-create-launch.sh).
import * as L from '../tests/integration/lib.mjs'
import { buildCreateLaunchIx, buildNewTokenLaunchIxs, checkLaunchMintClient, deriveLaunchParams, newMintFinalSpace } from '../../app/src/solana/create-launch.ts'
import { fetchLaunch, fetchMintMeta } from '../../app/src/solana/stirps.ts'

const rpc = L.makeRpc('http://127.0.0.1:8899')
const o = { rpcUrl: 'http://127.0.0.1:8899' }
const toLib = (i) => L.ix(i.programAddress, i.accounts.map((m) => ({ address: m.address, signer: m.role >= 2, writable: m.role === 1 || m.role === 3 })), Buffer.from(i.data))
const creator = L.newKeypair()
await rpc.airdrop(creator.address, 10)
const now = BigInt(await rpc.clock())
const input = (id) => ({ launchId: id, coinsForSaleWhole: '10000', perPhoneCapWhole: '1000', priceSolPerCoin: '0.0001', decimals: 6, windowStartSec: now, windowEndSec: now + 3600n, minRaiseSol: '0.05', poolShareBps: 8000, tgeUnlockBps: 5000, vestingDurationSecs: 604800n, unsoldPolicy: 'ReturnToCreator' })

// Mode B: new coin + launch, one transaction, creator is the only signer.
const p1 = deriveLaunchParams(input(BigInt(Date.now())), now).params
const rent = await rpc.rentExempt(newMintFinalSpace('Stirps Proof', 'PROOF'))
const { mint, instructions } = await buildNewTokenLaunchIxs({ programId: L.STIRPS, creator: creator.address, name: 'Stirps Proof', symbol: 'PROOF', decimals: 6, params: p1, mintRentLamports: rent })
const r1 = await rpc.send(instructions.map(toLib), creator, [creator])
console.log(`Mode B: one tx, ${r1.size} bytes, ${r1.cu} CU, signers: creator only`)
const a1 = L.stirpsPdas(creator.address, p1.launchId)
const l1 = await fetchLaunch(o, a1.launch)
const meta = await fetchMintMeta(o, mint)
const mintAcc = await rpc.account(mint)
const chk = checkLaunchMintClient(mintAcc.data, mintAcc.owner)
console.log('  launch decoded by the app:', l1.state, 'coinsForSale', String(l1.coinsForSale), 'poolCoins', String(l1.poolCoins), 'price', `${l1.priceNum}/${l1.priceDen}`)
console.log('  mint meta:', meta.name, meta.symbol, 'decimals', meta.decimals, '| client mint check on the real bytes:', chk.error ?? 'accepted', '| supply', String(chk.supply))
console.log('  sale vault holds', String(await rpc.tokenAmount(a1.saleVault)), '| creator ATA left', String(await rpc.tokenAmount(L.ataOf(creator.address, mint, L.TOKEN_2022))))

// Mode A: an existing fixed-supply classic mint.
async function classicMint(freeze) {
  const k = L.newKeypair()
  const ata = L.ataOf(creator.address, k.address, L.TOKEN)
  await rpc.send([
    L.sysCreateAccount(creator.address, k.address, await rpc.rentExempt(82), 82, L.TOKEN),
    L.initMint2(k.address, 6, creator.address, freeze ? creator.address : null, L.TOKEN),
    L.ataCreate(creator.address, creator.address, k.address, L.TOKEN),
    L.mintTo(k.address, ata, creator.address, 18_000n * 1_000_000n, L.TOKEN),
    L.revokeAuthority(k.address, creator.address, 0, L.TOKEN),
  ], creator, [creator, k])
  return k.address
}
const good = await classicMint(false)
const ga = await rpc.account(good)
console.log('Mode A: client check on a fixed-supply classic mint:', checkLaunchMintClient(ga.data, ga.owner).error ?? 'accepted')
const p2 = deriveLaunchParams(input(BigInt(Date.now()) + 1n), now).params
const r2 = await rpc.send([toLib(await buildCreateLaunchIx({ programId: L.STIRPS, creator: creator.address, coinMint: good, coinTokenProgram: L.TOKEN, params: p2 }))], creator)
console.log(`  create_launch: ${r2.size} bytes, ${r2.cu} CU, state ${(await fetchLaunch(o, L.stirpsPdas(creator.address, p2.launchId).launch)).state}`)

const frozen = await classicMint(true)
const fa = await rpc.account(frozen)
console.log('Freeze-authority mint: client check says', checkLaunchMintClient(fa.data, fa.owner).error)
const p3 = deriveLaunchParams(input(BigInt(Date.now()) + 2n), now).params
const why = await L.expectFail(rpc.send([toLib(await buildCreateLaunchIx({ programId: L.STIRPS, creator: creator.address, coinMint: frozen, coinTokenProgram: L.TOKEN, params: p3 }))], creator), /CoinHasFreezeAuthority|0x17/)
console.log('  and the program refuses it:', /CoinHasFreezeAuthority/.exec(why)?.[0] ?? why.split('\n').find((l) => /Error/.test(l)))

#!/usr/bin/env bash
# Deploys the tested devnet build to Solana devnet, then seeds it and checks
# the app's decoder against the live cluster. Devnet only; run in WSL.
#
#   bash anchor/scripts/deploy-devnet.sh
#
# Needs (all outside git, in ~/stirps-keys):
#   stirps-program.json      program keypair (muLcbAs1…Umy)
#   devnet-deployer.json     fee payer + upgrade authority, funded with ~2.5 devnet SOL
#                            (program data rent 1.561 SOL at today's devnet rent; seeding ~0.65 SOL)
#   devnet-pass-signer.json  pass signer; its seed is SEEKER_PASS_SIGNER_SECRET in .env
# and the devnet .so at ~/scratch/sbf-out/devnet-v3/stirps.so
# (cargo-build-sbf --tools-version v1.57 --arch v3 --features devnet; the build run.sh
# deployed and tested under devnet's cloned feature set). Devnet refuses SBPF v0 to v2
# deployments (SIMD-0500), so this script refuses them first.
# Prints public keys, signatures and links only.
set -euo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null
URL=https://api.devnet.solana.com
K="$HOME/stirps-keys"
SO="$HOME/scratch/sbf-out/devnet-v3/stirps.so"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PROGRAM=$(solana-keygen pubkey "$K/stirps-program.json")
DEPLOYER=$(solana-keygen pubkey "$K/devnet-deployer.json")
[ "$PROGRAM" = muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy ] || { echo "unexpected program keypair"; exit 1; }
[ "$(curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getGenesisHash"}' $URL | grep -o 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG')" ] || { echo "not devnet"; exit 1; }

SBPF=$(od -An -t u4 -j 48 -N 4 "$SO" | tr -d ' ')
[ "$SBPF" -ge 3 ] || { echo "refusing: $SO is SBPF v$SBPF; devnet only accepts v3+ deployments (SIMD-0500)"; exit 1; }
echo "program $PROGRAM · deployer $DEPLOYER"
echo ".so sha256 $(sha256sum "$SO" | cut -c1-16)… ($(stat -c %s "$SO") bytes)"
echo "deployer balance: $(solana balance "$DEPLOYER" --url $URL)"

if solana program show "$PROGRAM" --url $URL --keypair "$K/devnet-deployer.json" >/dev/null 2>&1; then
  echo "program already deployed; not redeploying"
else
  solana program deploy "$SO" --program-id "$K/stirps-program.json" \
    --keypair "$K/devnet-deployer.json" --upgrade-authority "$K/devnet-deployer.json" \
    --url $URL --with-compute-unit-price 1 --max-sign-attempts 20
fi
solana program show "$PROGRAM" --url $URL --keypair "$K/devnet-deployer.json"

cd "$REPO"
RPC_URL=$URL KEYS_DIR="$K" node anchor/scripts/seed-devnet.mjs

echo "--- app decoder (app/src/solana/stirps.ts) against public devnet RPC ---"
node --no-warnings --input-type=module -e "
import { fetchLaunches, fetchMintMeta } from '$REPO/app/src/solana/stirps.ts'
const o = { rpcUrl: '$URL' }
const all = await fetchLaunches(o)
console.log('fetchLaunches:', all.length, 'launch(es)')
for (const { address, launch } of all) {
  const m = await fetchMintMeta(o, launch.coinMint)
  console.log(address, JSON.stringify({ name: m?.name, symbol: m?.symbol, state: launch.state, phones: launch.totalParticipants, capStar: String(launch.capStar), poolState: launch.poolState, lpBurnAmount: String(launch.lpBurnAmount), creatorSolClaimed: launch.creatorSolClaimed }))
}"

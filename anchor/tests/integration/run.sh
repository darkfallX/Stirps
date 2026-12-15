#!/usr/bin/env bash
# Runs the Stirps validator suite in WSL.
#   bash run.sh devnet    # devnet build + real Raydium CPMM devnet bytecode
#   bash run.sh mainnet   # mainnet build: commit_direct with a real SGT, no pass path
#
# The local validator copies the TARGET CLUSTER'S FEATURE SET (--clone-feature-set)
# and Stirps is deployed through `solana program deploy`, exactly as on the real
# cluster. Loading the program at genesis skips deploy-time ELF verification:
# that is how an SBPF v0 build passed this suite and was then refused by devnet,
# which has disabled v0 to v2 deployments (SIMD-0500).
#
# Needs: ~/scratch/sbf-out/{mainnet,devnet}-v3/stirps.so (cargo-build-sbf --arch v3),
#        ~/stirps-keys/stirps-program.json (program keypair, outside git) and
#        ~/scratch/validator-fixtures/{raydium_cpmm.so,amm_config.json,create_pool_fee.json}
#        (dumped once from devnet with `solana account`).
set -euo pipefail
MODE="${1:-devnet}"
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null
HERE="$(cd "$(dirname "$0")" && pwd)"
FIX="$HOME/scratch/validator-fixtures"
KEYS="$HOME/scratch/validator-keys"
LEDGER="$HOME/scratch/test-ledger-$MODE"
SO="${SBF_DIR:-$HOME/scratch/sbf-out/$MODE-v3}/stirps.so"
PROGRAM_KEYPAIR="$HOME/stirps-keys/stirps-program.json"
if [ "$MODE" = devnet ]; then CLUSTER=https://api.devnet.solana.com; else CLUSTER=https://api.mainnet-beta.solana.com; fi
LOCAL=http://127.0.0.1:8899
mkdir -p "$KEYS"
[ -f "$KEYS/admin.json" ] || solana-keygen new --no-bip39-passphrase --silent -o "$KEYS/admin.json" >/dev/null
[ -f "$KEYS/sgt-buyer.json" ] || solana-keygen new --no-bip39-passphrase --silent -o "$KEYS/sgt-buyer.json" >/dev/null
ADMIN=$(solana-keygen pubkey "$KEYS/admin.json")
BUYER=$(solana-keygen pubkey "$KEYS/sgt-buyer.json")
echo "program $(sha256sum "$SO" | cut -c1-16)… $(stat -c %s "$SO") bytes, SBPF e_flags $(od -An -t u4 -j 48 -N 4 "$SO" | tr -d ' ')"

# Real mainnet SGT bytes; the token account's owner field is set to the test buyer.
node "$HERE/sgt-accounts.mjs" "$HERE/../../../crates/stirps-core/tests/fixtures" "$BUYER" "$FIX"

ARGS=(--reset --quiet --ledger "$LEDGER" --rpc-port 8899 --clone-feature-set --url "$CLUSTER"
  --account 5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj "$FIX/sgt_mint.json"
  --account BLJGXXKnNdZEaXTGqZaaNoZ1UkkbD1dXht8DjVz2eeZV "$FIX/sgt_token_account.json")
if [ "$MODE" = devnet ]; then
  # Raydium is someone else's already-deployed program: loading its real bytecode at genesis is fine.
  ARGS+=(--upgradeable-program DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb "$FIX/raydium_cpmm.so" none
    --account 5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy "$FIX/amm_config.json"
    --account 3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy "$FIX/create_pool_fee.json")
fi

solana-test-validator "${ARGS[@]}" > "$HOME/scratch/validator-$MODE.log" 2>&1 &
VPID=$!
trap 'kill $VPID 2>/dev/null; wait $VPID 2>/dev/null || true' EXIT
for i in $(seq 1 240); do
  if curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' $LOCAL | grep -q '"ok"'; then break; fi
  sleep 0.5
done
echo "validator up ($MODE, feature set cloned from $CLUSTER), admin=$ADMIN sgt-buyer=$BUYER"

# Deploy like the real cluster: buffer upload + DeployWithMaxDataLen, with deploy-time verification.
solana airdrop 20 "$ADMIN" --url $LOCAL >/dev/null
solana program deploy "$SO" --program-id "$PROGRAM_KEYPAIR" --keypair "$KEYS/admin.json" \
  --upgrade-authority "$KEYS/admin.json" --url $LOCAL | grep -E "Program Id|Signature" || { echo "DEPLOY FAILED"; exit 1; }

MODE="$MODE" ADMIN_KEYPAIR="$KEYS/admin.json" SGT_BUYER_KEYPAIR="$KEYS/sgt-buyer.json" \
  node --test --test-concurrency=1 "$HERE/stirps.test.mjs"

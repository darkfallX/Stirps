#!/usr/bin/env bash
# Local validator + prove-create-launch.mjs. WSL only; no devnet, no keys from ~/stirps-keys.
set -euo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null
ADMIN=$(solana-keygen pubkey "$HOME/scratch/validator-keys/admin.json")
solana-test-validator --reset --quiet --ledger "$HOME/scratch/test-ledger-create" --rpc-port 8899 \
  --upgradeable-program muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy "$HOME/scratch/sbf-out/devnet/stirps.so" "$ADMIN" > "$HOME/scratch/validator-create.log" 2>&1 &
VPID=$!
trap 'kill $VPID 2>/dev/null; wait $VPID 2>/dev/null || true' EXIT
for i in $(seq 1 240); do
  if curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:8899 | grep -q '"ok"'; then break; fi
  sleep 0.5
done
solana airdrop 20 "$ADMIN" --url http://127.0.0.1:8899 >/dev/null
solana program deploy "$HOME/scratch/sbf-out/devnet-v3/stirps.so" --program-id "$HOME/stirps-keys/stirps-program.json"   --keypair "$HOME/scratch/validator-keys/admin.json" --upgrade-authority "$HOME/scratch/validator-keys/admin.json" --url http://127.0.0.1:8899 | grep "Program Id"
node --no-warnings "$(cd "$(dirname "$0")" && pwd)/prove-create-launch.mjs"

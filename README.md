# Stirps

**One equal share per Seeker phone, at one fixed price.** Stirps is a launchpad for the Solana Seeker where a new coin's first sale goes to real people, not to whoever is fastest or runs the most wallets.

On Solana today, bots buy a new coin in its first block and sell it to people a few seconds later. Stirps removes both of their edges:
- **Speed:** everyone commits during a window and pays the same price.
- **Wallet farms:** the sale counts Seeker Genesis Tokens (one per phone), not wallets.

The app's **Sniper Board** is the live proof of the problem: with CoinGecko data it shows, for real new Solana launches, how much was bought in the very first block.

Built Dec 13–15, 2026 for the **Long Tail: Seeker Mobile Apps with CoinGecko Data** track, starting from the official Solana Mobile Expo template. Native Android.

---

## How a launch works

1. **Create.** A project locks its coin into the program: the coins for sale, the coins for the pool, one fixed price, a per-phone cap split into 10 levels, a commit window, a minimum raise, the pool share, an unlock schedule, and an unsold policy (return or burn).
   - Only fixed-supply coins are accepted: no mint authority, no freeze authority, and only metadata extensions on Token-2022.
   - The app can also mint a new coin and create the launch in **one transaction signed by the wallet alone**.
2. **Commit.** During the window, each Seeker phone commits once, from 1/10 to 10/10 of the cap, and signs in its wallet. A second commit from the same phone is **refused on chain**.
3. **Equal split.** When the window ends, anyone can close it:
   - not full: everyone gets what they committed;
   - oversubscribed: the program computes one equal cap for everyone (water-filling, C\*), and the extra SOL comes back. Arriving early buys nothing.
4. **Open.** The program itself opens a **Raydium CPMM pool at the sale price** and **burns 100% of the LP tokens** in the same instruction, so the liquidity can never be pulled.
5. **Claim.** Buyers claim their coins on the project's unlock schedule (for example 50% at open, the rest over 7 days) plus any excess SOL. The creator claims the proceeds.
6. **Track.** A coin page follows the pool after open: live reserves, price against the launch price, and LP supply, read straight from the chain.

**Fail-safes:**
- If the minimum raise isn't met, the launch fails and every buyer takes back their **full deposit** from the program. The creator can only reclaim the coins and the pool reserve, never buyer SOL.
- If nobody opens the pool within **3 days** of close, anyone can call `fail_stuck_launch`, and the same full refunds apply.

---

## Install and test the APK

| APK | For | Size | SHA-256 |
|---|---|---|---|
| `stirps-arm64-v8a.apk` | Solana Seeker and 64-bit Android phones | 46,286,222 bytes (44.1 MiB) | `97a969a07d60d8ec134b6d8c2eeee251f20762a49d8d4965dd202e4c7f8efe6f` |
| `stirps-x86_64.apk` | Android emulators on x86_64 laptops | 47,878,165 bytes (45.7 MiB) | `6d63b19efa939206dfebd2dafc0b7600db4ed91441f5571c0cd3b75be0dba0e5` |

| | |
|---|---|
| Download | **Pending:** the GitHub Release link goes here once the repo is published |
| Built from | `app/android/app/build/outputs/apk/release/` (built locally; not committed) |
| Signature | `apksigner verify`: both verify (v2), Android **debug** certificate. Fine for sideloading; the dApp Store needs a release key. |
| Network | Devnet (program, RPC, passes). SGT and `.skr` checks read mainnet. |

**1. Install:** on a phone, `adb install stirps-arm64-v8a.apk` or open the file on the phone. On an x86_64 Android emulator, `adb install stirps-x86_64.apk` or drag the file onto the emulator window.

**2. Server:** nothing to set up. The app talks to the live Stirps server at **`https://stirps-production.up.railway.app`** over Wi-Fi or mobile data, with no USB and no local server. Live prices, the Sniper Board, the Seeker check and passes all come from there. The app never holds an API key, and the build only connects over HTTPS. To use your own deployment of `server/`, open Profile -> Developer: paste its `https://` URL and tap **Test connection**.

**3. Try the three modes:**
- **Seeker owner:** connect the wallet (Mobile Wallet Adapter / Seed Vault). Profile shows **Seeker #N**, from the real mainnet SGT, and your `.skr` Seeker ID if you set one. Open the live launch **Stirps Fair (FAIR)** (open through Dec 31), pick a level, read exactly what you will sign, confirm in the wallet, and get a receipt with an Explorer link. Then tap **Try a second commit**: the program refuses it, and the failed transaction lands on chain with its own Explorer link.
- **Judge without a Seeker:** Profile, Judge pass: enter one of these codes. A loud "Judge pass · devnet · not a Seeker" banner stays on screen.

  | Devnet judge codes | |
  |---|---|
  | `judge-StirpsDemo01` | `judge-StirpsDemo06` |
  | `judge-StirpsDemo02` | `judge-StirpsDemo07` |
  | `judge-StirpsDemo03` | `judge-StirpsDemo08` |
  | `judge-StirpsDemo04` | `judge-StirpsDemo09` |
  | `judge-StirpsDemo05` | `judge-StirpsDemo10` |

  They are devnet only and never work on mainnet. Each code acts as one phone per launch: pick one, commit on **Stirps Fair (FAIR)** (open through Dec 31), then tap **Try a second commit** to see the same code refused on chain.
- **Watch mode:** any wallet without an SGT, or no wallet at all. Browse launches, the Sniper Board and coin pages; committing is locked with a plain explanation.

**Devnet SOL:** committing needs a little (level 1/10 of FAIR is 0.01 SOL, plus about 0.00067 SOL of rent that comes back). On a non-Seeker Android phone, install **Phantom** or **Solflare** and switch it to **Solana Devnet** (in Phantom: Settings, Developer Settings, Testnet Mode).
Then tap **Get 0.15 devnet SOL** in Stirps (Profile, or on a live launch when the wallet is nearly empty), or use [faucet.solana.com](https://faucet.solana.com).

---

## How Stirps uses the CoinGecko Pro API

Every call goes through the Stirps server (`server/src/coingecko.ts`), with caching, rate limits and a stale-cache fallback. **The key stays on the server:** it is not in the app, the APK (secret scan of every APK entry: CLEAN) or git history (secret scan of all objects: CLEAN). Every screen that shows CoinGecko data says **"Data by CoinGecko API"**.

| Where | What it shows | Endpoints |
|---|---|---|
| **Sniper Board** | For real new Solana launches, how much of the first minute's buy volume was **bought in the launch block** and in the first 2 seconds, and the top-3 wallet share. Each launch gets a speed bar. Medians across complete receipts (only launches paged back to their very first trade). Migration pools are excluded. | `onchain/networks/solana/new_pools`, `trending_pools`, `pools/{pool}/trades` (cursor paging), `pools/multi/…` |
| **Receipt** | The first-60-seconds ledger, top early buyers, price since the first trade, and the same launch on Stirps for comparison | as above |
| **Every price in dollars** | SOL/USD on launch cards, the commit summary, receipts and the pool page | `simple/price` |
| **Create Launch** | Median FDV, liquidity and 24 h volume of real recent Solana launches, next to the FDV your price implies | `new_pools`, `trending_pools` |
| **Coin tracker** | Price, a 24 h hourly sparkline, market cap/FDV, liquidity, volume, the holder distribution bar, top holders, and mint/freeze authority (shown as "Not reported" when CoinGecko doesn't know: never assumed safe) | `tokens/{mint}`, `tokens/{mint}/info`, `tokens/{mint}/top_holders`, `pools/{pool}/ohlcv/hour` |

The wording stays honest: "bought in the launch block", never "bots".

---

## How Stirps uses Solana Mobile

- **Official template:** scaffolded from `solana-mobile/templates` `mobile/expo-kit-anchor` (Expo 58, React Native 0.88, New Architecture).
- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit` 4.4): connect, sign-in messages, and every transaction. On a Seeker the wallet signs with the Seed Vault. Transactions are legacy, with the wallet as fee payer, sent with `signAndSendTransactions` and confirmed by polling.
- **Seeker Genesis Token (Token-2022):** the server finds a wallet's SGT on mainnet and checks it the way the official verifier does: group `GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`, metadata pointer and group-member mint, tested on real mainnet bytes. The mainnet program build checks the SGT itself, on chain.
- **`.skr` Seeker ID:** the wallet's AllDomains main domain, resolved in two mainnet reads. The name only shows if this wallet still owns it and it hasn't expired, and the TLD must be `.skr`. Tested on real mainnet bytes.
- **Home-screen widget:** a native Android countdown to the next launch, a local Expo module (`app/modules/stirps-widget`, Kotlin `AppWidgetProvider`). It ticks without waking the app and opens the launch when tapped.
- **Launch reminders:** local Android notifications at window open and close (`expo-notifications`). They work without any server.

---

## Devnet passes vs. the mainnet SGT check (trust model)

SGTs exist **only on mainnet**, and the program runs on **devnet** for testing. So there are two builds of the same program:

| | Mainnet build (default) | Devnet build (`--features devnet`) |
|---|---|---|
| How a phone proves it is a Seeker | `commit_direct`: the program reads the Token-2022 SGT mint and token account on chain (group membership, owner, balance) | `commit_with_pass`: a pass signed (Ed25519) by the Stirps server after a sign-in message and a **mainnet** SGT check |
| Who you trust | Nobody but the chain | The server's pass signer, for "this wallet holds this SGT" |
| One per phone | CommitRecord PDA `[launch, sgt_mint]` | Same PDA, seeded by the SGT mint (or the judge code's pseudo-mint) |
| Pass code in the binary | **None:** `commit_with_pass` is compiled out (0 occurrences in the mainnet `stirps.so`) | Present |

- **What a pass binds:** a tag, the program id, the cluster, the launch, the buyer, the mint and an expiry. The program checks that the Ed25519 instruction sits in the same transaction, with one signature, and that its signer is the one stored in Config.
- **Refused on chain** (tested): replays on another launch or buyer, expired passes, wrong signers, and cross-instruction offsets.
- **Judge codes** are devnet-only. Each code becomes a pseudo-mint `sha256("STIRPS_JUDGE_MINT" ‖ code)`, so one code acts as one phone per launch. Codes have a use limit and rate limits, and the server stores only their hash.

---

## Live on devnet

| | Address |
|---|---|
| Program (SBPF v3) | [`muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy`](https://explorer.solana.com/address/muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy?cluster=devnet) |
| Config PDA | `8ZZCNi3qzXnEV6H7TNow6CGqc7u3YbVp5z6uy8cs776o` |
| Pass signer | `3Y47L6FCtaxbBrodh8GDCAUypePeDSYZJKSpQ1mrw8C3` |
| **Stirps Fair (FAIR)**: live until 2026-12-31 23:59 UTC | [`EfdeGZjN1V6TZKtpnwF57QxbVPW3LhdqEZ5a982Q1RcM`](https://explorer.solana.com/address/EfdeGZjN1V6TZKtpnwF57QxbVPW3LhdqEZ5a982Q1RcM?cluster=devnet) |
| **Stirps Root (ROOT)**: live until 2026-12-17 15:40 UTC | [`GKxBKuTdUpoi8DyrKLhUEbHZeBCV4kamUNDowBUCLbeq`](https://explorer.solana.com/address/GKxBKuTdUpoi8DyrKLhUEbHZeBCV4kamUNDowBUCLbeq?cluster=devnet) |
| **Stirps Demo (STPD)**: full lifecycle, pool open | [`5kQnutf6nuxwLiJBVCb7btJKFJCKHZRAxX8hSToMCUiA`](https://explorer.solana.com/address/5kQnutf6nuxwLiJBVCb7btJKFJCKHZRAxX8hSToMCUiA?cluster=devnet) |
| STPD Raydium CPMM pool | [`2J4NacPJ5x2GxbSyh7XeZfJfsYmAE6Po9nixvgcARcxG`](https://explorer.solana.com/address/2J4NacPJ5x2GxbSyh7XeZfJfsYmAE6Po9nixvgcARcxG?cluster=devnet) |
| Pool-open transaction (LP burned) | [`6563RhAM49sg…fy5Jrg`](https://explorer.solana.com/tx/6563RhAM49sgt3qUBSRgBhe19jX6n72C93Jx3vjRbHYX4boG6N9hXFjFCjG3ukcpeVrjMGCFUpGWuhsHgyfy5Jrg?cluster=devnet) |

STPD, as read back with the app's own decoders:
- three commits at levels 1, 10 and 10 (2,100 coins asked for 1,500), giving an equal cap of **700** coins;
- pool reserves exactly **0.12 SOL and 1,200 coins**, which is the launch price;
- **379,473,219 LP burned, live LP supply 0**.

`node app/scripts/verify-devnet.ts` re-checks all of this, read-only.

### Tests (all run on 2026-12-14)

| Suite | Result |
|---|---|
| `crates/stirps-core` (split math, mint, SGT and pass checks, real mainnet fixtures) | **53/53** |
| Anchor program host tests (layout fixtures, Raydium constants), mainnet and devnet builds | **5/5** and **5/5** |
| Validator suite: **real Raydium CPMM bytecode** and real SGT bytes, under each cluster's **cloned feature set**, deployed through the CLI | **devnet 12/12** (35 on-chain refusal checks, 51 exact value checks), **mainnet 2/2** |
| `server/` | **66/66** |
| `app/`: instruction builders byte for byte against the validator suite and the IDL, errors, signing, view logic | **128/128** |
| App's create-launch instructions on a validator (`anchor/scripts/prove-create-launch.sh`) | new coin + launch in one 975-byte transaction, creator the only signer; freeze-authority coin refused |

---

## 3-minute demo script

The video goes here once it is recorded: **pending**. It shows only things that really happen:

1. **The idea (first 20 s):** one equal share per Seeker phone, at one fixed price. Open the live launch FAIR (or ROOT before Dec 17).
2. **Why it matters:** a quick look at the Sniper Board. Live CoinGecko receipts show how much of today's Solana launches was bought in the launch block and the first 2 seconds.
3. **Commit on a Seeker:** pick a level, read exactly what you sign, confirm in the Seed Vault wallet, and see the receipt.
4. **Second commit:** "Try a second commit" is refused **on chain**; open the failed transaction in Explorer.
5. **Equal split and pool:** STPD's window closed at the equal cap (C\* = 700), and its Raydium pool opened at the sale price with LP supply 0.
6. **The coin page:** live reserves and price against the launch price.
7. **Watch mode:** a phone with no SGT can browse but not commit.

---

## Run and build locally

Needs Node 22+.

```bash
# Server (CoinGecko cache, Sniper Board, SGT and .skr checks, passes)
cp .env.example .env              # fill in CG_PRO_KEY etc. Never commit .env.
cd server && npm install && npm test && npm start          # :8787
npm run judge:add -- "Judge A"     # issue a devnet judge code (printed once, stored hashed)
docker build -t stirps-server server/   # or deploy server/Dockerfile to Railway, Render or Fly.io; set the .env keys as host secrets

# App
cd app && npm install && npm run typecheck && npx expo lint && npm test

# Rust core
cd crates/stirps-core && cargo test

# Program (WSL/Linux; platform-tools v1.57; devnet rejects SBPF below v3)
cd anchor/programs/stirps
cargo-build-sbf --tools-version v1.57 --arch v3 --features devnet --sbf-out-dir ~/scratch/sbf-out/devnet-v3
bash anchor/tests/integration/run.sh devnet     # validator suite (clones devnet features, deploys via CLI)
bash anchor/scripts/deploy-devnet.sh            # deploy + seed ROOT/STPD (devnet only; keys outside git)
node anchor/scripts/create-open-launch.mjs      # add FAIR, open through Dec 31 (devnet only, idempotent)
```

**Android release APK:**

```bash
cd app && npx expo prebuild --platform android
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon   # phones
./gradlew assembleRelease -PreactNativeArchitectures=x86_64 --no-daemon                  # emulators
```

Each build replaces the APK in `app/build/outputs/apk/release/`, so copy the first one somewhere else before building the second.

On **Windows**, reanimated's C++ object paths pass 260 characters, and the SDK's CMake 3.22.1 ships a ninja (1.10.2) that isn't long-path aware. Point `cmake.dir` in `app/android/local.properties` at a CMake 3.22.1 copy that has the official ninja **1.12.1**, and set Windows `LongPathsEnabled=1`.

---

## Status and limitations

**Verified:**
- **The mainnet build exists and passes its tests**, with the real mainnet SGT under mainnet's cloned feature set. It is the default build: it checks the SGT on chain (`commit_direct`), and the pass code isn't compiled in at all. Its open_pool code is the same code the devnet build runs against the real Raydium bytecode; only the pinned Raydium addresses differ. Devnet is used for judging; it isn't a limit of the design.
- the program on devnet, including the full lifecycle and the real Raydium pool;
- every test suite above;
- the live HTTPS server (`https://stirps-production.up.railway.app`: CoinGecko configured, the persistent pass signer `3Y47L6FC…w8C3`);
- the signed release APK, with the widget compiled in and no secrets inside;
- the git history, with no secrets in any object.

**Not done yet:**
- **Not yet run on a Seeker.** On a non-Seeker Android phone (Xiaomi, Android 14) it installs and runs with no crashes, and the widget registers. A commit and Seed Vault signing on a real Seeker haven't been recorded yet.
- **No demo video.**
- **No release keystore.** The APK is debug-signed; the dApp Store needs a release key.
- **`.skr` covers main domains only.** Names a wallet owns but never set as main don't show.
- **`fail_stuck_launch`'s success path hasn't run end to end.** The app has the button ("Cancel stuck launch · enable refunds", shown 3 days after close), and the validator suite checks its refusals (`WrongState` while live, `WindowNotEnded` inside the 3 days). The success path needs 3 days to pass, which a local validator can't fast-forward, so it hasn't been run end to end.
- **The second-commit demo needs the wallet's cooperation.** It asks the wallet to sign only (`signTransactions`) and sends with preflight off, so the refusal lands on chain. Some wallets refuse to sign a transaction their simulation says will fail. This hasn't been tried with the Seed Vault wallet on a device. If it refuses, the app still shows the refusal, but without an on-chain transaction to open.

Stirps runs on devnet. Nothing here touches mainnet funds.

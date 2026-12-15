<div align="center">

<img src="assets/logo.svg" width="92" height="92" alt="Stirps" />

# Stirps

**One equal share per Seeker phone, at one fixed price.**

A fair-launch launchpad where every Solana Seeker phone gets one equal slot, with zero speed edge and zero bot farms.<br/>
A native Android app built for the **Long Tail: Seeker Mobile Apps with CoinGecko Data** track.

<p>
  <img src="https://img.shields.io/badge/SOLANA_MOBILE-MWA_%2B_SEED_VAULT-9945FF?style=for-the-badge&labelColor=171317" alt="Solana Mobile MWA + Seed Vault" />
  <img src="https://img.shields.io/badge/EXPO-ANDROID-F97316?style=for-the-badge&logo=expo&logoColor=white&labelColor=171317" alt="Expo Android" />
  <img src="https://img.shields.io/badge/COINGECKO-PRO_DATA-8DC63F?style=for-the-badge&labelColor=171317" alt="CoinGecko Pro Data" />
  <img src="https://img.shields.io/badge/RAYDIUM-CPMM_%2B_LP_BURN-38BDF8?style=for-the-badge&labelColor=171317" alt="Raydium CPMM + LP Burn" />
</p>

<p>
  <img src="https://img.shields.io/badge/ANCHOR-RUST_ON--CHAIN-EA580C?style=for-the-badge&logo=rust&logoColor=white&labelColor=171317" alt="Anchor Rust On-Chain" />
  <img src="https://img.shields.io/badge/SOLANA-DEVNET_LIVE-14F195?style=for-the-badge&logo=solana&logoColor=white&labelColor=171317" alt="Solana Devnet Live" />
  <img src="https://img.shields.io/badge/TESTS-283_PASSING-22C55E?style=for-the-badge&labelColor=171317" alt="283 Tests Passing" />
</p>

<p>
  <a href="https://github.com/darkfallX/Stirps/releases/tag/v0.1.0"><strong>Download APK (v0.1.0)</strong></a> ·
  <a href="WALKTHROUGH.md"><strong>Step-by-step Walkthrough</strong></a> ·
  <a href="https://youtu.be/1Y9FBflZjZ0"><strong>Watch the demo (2:19)</strong></a> ·
  <a href="https://x.com/Darkfall_x/status/2132939527455219867"><strong>X Thread</strong></a> ·
  <a href="#try-stirps-in-2-minutes"><strong>Try it on Devnet</strong></a> ·
  <a href="#how-a-fair-launch-works"><strong>How it works</strong></a> ·
  <a href="#roadmap-from-hackathon-build-to-a-live-launchpad"><strong>Roadmap</strong></a>
</p>

</div>

---

When a new coin launches on Solana today, bots buy in the very first block and dump on real people seconds later. Stirps removes both of their unfair edges:

- **No speed advantage:** everyone commits during a time window and pays the exact same price.
- **No wallet farms:** the on-chain program counts **Seeker Genesis Tokens** (one per physical phone), not wallets. A bot farm cannot spin up hundreds of real phones.

Starting from the official Solana Mobile Expo template, Stirps ships native Android release builds (`arm64-v8a` for phones + `x86_64` for emulators).

<a id="screenshots"></a>
<p align="center">
  <img src="assets/screenshots/launches.png" width="205" alt="Stirps Launches screen" />
  <img src="assets/screenshots/sniper-board.png" width="205" alt="Stirps Sniper Board" />
  <img src="assets/screenshots/pool-verified.png" width="205" alt="Verified Raydium CPMM pool with 0 LP supply" />
  <img src="assets/screenshots/create-launch.png" width="205" alt="Create a Launch with CoinGecko comparables" />
</p>

---

## How a Fair Launch Works

Every step is enforced on Solana by the Stirps Anchor program, not by a backend database.

```mermaid
flowchart LR
    A["1. Create Launch<br/>Fixed-supply coin locked<br/>in program vault"] --> B["2. Commit Window<br/>1 Seeker = 1 commit<br/>Fixed price, 10 levels"]
    B --> C{"3. Window Closes<br/>Min raise met?"}
    C -- "Yes" --> D["4. Equal Split (C*)<br/>Oversubscribed? Equal cap<br/>per phone + excess SOL back"]
    C -- "No (or stuck 3d)" --> R["100% Automatic Refund<br/>Buyers take full SOL back<br/>Creator reclaims coins"]
    D --> E["5. Raydium Pool Opens<br/>Program opens CPMM pool<br/>and burns 100% of LP"]
    E --> F["6. Claim & Track<br/>Buyers claim coins + SOL<br/>Live on-chain pool tracker"]
```

1. **Create:** A project locks its coins in the program with one fixed price, a per-phone cap (10 sizes), a commit window, a minimum raise, a liquidity pool share, and an unlock schedule. Only safe fixed-supply coins are allowed (no mint authority, no freeze authority). Projects can even mint a brand-new Token-2022 coin and create the launch in **one single wallet transaction**.
2. **Commit:** While the window is open, each Seeker phone commits once and confirms with its fingerprint. A second commit from the same phone is **refused on chain**.
3. **Equal split:** When the window closes, anyone can trigger the split:
   - **Not full:** every phone gets the exact amount it committed.
   - **Oversubscribed:** the program computes one equal cap per phone (water-filling) and refunds the extra SOL automatically. Arriving first buys nothing.
4. **Open pool & burn LP:** The program itself opens a **Raydium CPMM pool at the exact launch price** and **burns 100% of the LP tokens** in the same instruction so liquidity can never be pulled.
5. **Claim:** Buyers claim their unlocked coins and any refunded SOL; creators claim their proceeds.
6. **Fail-safes:** If the minimum raise isn't reached, or if a closed launch is not opened within 3 days (`Cancel stuck launch`), every buyer gets **100% of their SOL back** directly from the program.

---

## Try Stirps in 2 Minutes

Stirps connects out of the box to the live HTTPS server at **`https://stirps-production.up.railway.app`** over Wi-Fi or mobile data. No USB cable, no local setup, and no API keys needed.

### Release APKs

| APK | Best for | Size | SHA-256 |
|---|---|---|---|
| `stirps-arm64-v8a.apk` | Solana Seeker & 64-bit Android phones | 46,289,870 bytes (44.1 MiB) | `678a52194edc60338e85628572236d40527cf9221a7457164b2115c104a96cdc` |
| `stirps-x86_64.apk` | Android emulators on x86_64 laptops | 47,881,813 bytes (45.7 MiB) | `18e337b7eec91ab11829c46a023823db04b0aa4b14109da784e753a07eb01ed0` |

- **Download:** [**GitHub Release `v0.1.0`**](https://github.com/darkfallX/Stirps/releases/tag/v0.1.0) (direct APK downloads: [`stirps-arm64-v8a.apk`](https://github.com/darkfallX/Stirps/releases/download/v0.1.0/stirps-arm64-v8a.apk) · [`stirps-x86_64.apk`](https://github.com/darkfallX/Stirps/releases/download/v0.1.0/stirps-x86_64.apk)).
- **Verification:** Both APKs pass `apksigner verify` (v2 scheme), enforce HTTPS-only transport, include the native Android countdown widget, and scan **CLEAN** across all 1,303 internal files for every server secret.

### Quick Walkthrough

*Want the full tap-by-tap phone guide plus every developer verification command? Open [**WALKTHROUGH.md**](WALKTHROUGH.md).*

1. **Install:** Open `stirps-arm64-v8a.apk` on your Android/Seeker phone (or drag `stirps-x86_64.apk` onto an x86_64 Android emulator).
2. **Wallet setup (Devnet):** On a non-Seeker phone, install **Solflare** or **Phantom** and switch it to **Solana Devnet**:
   - **Solflare:** Settings -> General -> Network -> **Devnet**. On your first transaction, Solflare may show an *"Unknown site"* prompt for `github.com/darkfallX/Stirps`; tap **"I trust this site"** to continue.
   - **Phantom:** Settings -> Developer Settings -> Testnet Mode -> **Devnet**.
3. **Choose your mode:**
   - **Seeker owner:** Tap **Profile -> Connect wallet**. Stirps reads your real mainnet Seeker Genesis Token and shows **`Seeker #N`** (plus your `.skr` Seeker ID if set).
   - **Judge without a Seeker:** Tap **Profile -> Judge pass** and enter any of the verified devnet codes below (a clear `"Judge pass · devnet · not a Seeker"` banner stays visible so devnet testing is always unmistakable):

     | Devnet judge codes | |
     |---|---|
     | `judge-StirpsDemo01` | `judge-StirpsDemo07` |
     | `judge-StirpsDemo02` | `judge-StirpsDemo08` |
     | `judge-StirpsDemo03` | `judge-StirpsDemo09` |
     | `judge-StirpsDemo04` | `judge-StirpsDemo10` |
     | `judge-StirpsDemo05` | `judge-StirpsDemo12` |

     *Devnet only. Never works on mainnet. Each code acts as one phone per launch.*
   - **Watch mode:** Browse every launch, the Sniper Board, and live coin/pool pages without connecting a wallet.
4. **Get free Devnet SOL in one tap:** On **Profile** (or on a live launch when your balance is low), tap **`Get 0.15 devnet SOL`** to fund your wallet directly from Stirps' built-in devnet faucet *(or use [faucet.solana.com](https://faucet.solana.com))*.
5. **Commit & verify anti-sybil protection:**
   - Open **Stirps Fair (`FAIR`)** (live through **Dec 31, 2026**), choose **`0.01 SOL`**, tap **`Commit 0.01 SOL`**, and confirm in your wallet.
   - Right after confirmation, tap **`Try a second commit`**. The on-chain program refuses the second commit from the same phone/code and returns an Explorer link.
6. **Inspect a completed launch & LP burn:** Open **Launches -> Ended -> Stirps Demo (`STPD`) -> View coin tracker** to see a live Raydium CPMM pool opened by the program with **`LP tokens that exist now: 0` (`VERIFIED`)**.

---

## CoinGecko Data at Work

All CoinGecko Pro API calls run through the Stirps backend (`server/src/coingecko.ts`) with SQLite caching, in-flight request deduplication, rate limiting, and stale-cache fallback. **No API key ever enters the mobile app, APK, or git history.** Every surface powered by CoinGecko displays **"Data by CoinGecko API"**.

<p align="center">
  <img src="assets/screenshots/sniper-board.png" width="230" alt="Sniper Board live CoinGecko feed" />
  <img src="assets/screenshots/sniper-receipt.png" width="230" alt="Sniper Receipt first-minute breakdown" />
  <img src="assets/screenshots/create-launch.png" width="230" alt="Create Launch CoinGecko comparables" />
</p>

| Product Surface | What It Shows Users | CoinGecko Pro Endpoints |
|---|---|---|
| **Sniper Board** | Proves the sniping problem live: pages trades of new Solana pools back to trade #1, measures the share bought in **Block 0**, **First 2 s**, and **Top 3 wallets**, excludes migration pools, and renders a visual **Speed Bar** per launch. | `onchain/networks/solana/new_pools`, `trending_pools`, `pools/{pool}/trades` (cursor paged), `pools/multi/…` |
| **Sniper Receipt** | Full first-60-second ledger (block number, launch-block buys, unique wallets, top 10 early buyers, price change since trade #1) compared side-by-side against how the same launch behaves on Stirps. | Same as above |
| **Live Dollar Pricing** | Real-time SOL/USD pricing across every launch card, commit confirmation sheet, receipt, and Raydium pool reserve valuation. | `simple/price` |
| **Create Launch Helper** | Median FDV, liquidity, and 24h volume across recent Solana launches shown right beside the creator's implied FDV so projects price fairly. | `new_pools`, `trending_pools` |
| **Coin Tracker** | Live price, 24h hourly sparkline, market cap/FDV, liquidity, volume, holder distribution bar, top holders, and transparent mint/freeze authority checks (`Revoked` / `Active` / `Not reported`). | `tokens/{mint}`, `tokens/{mint}/info`, `tokens/{mint}/top_holders`, `pools/{pool}/ohlcv/hour` |

---

## Solana Mobile Integration

- **Official Solana Mobile Template:** Built from `solana-mobile/templates` (`mobile/expo-kit-anchor`, Expo 58, React Native 0.88 New Architecture).
- **Mobile Wallet Adapter & Seed Vault:** Uses `@wallet-ui/react-native-kit` for wallet connect, Sign-In With Solana (SIWS), and legacy transaction signing with fingerprint confirmation on Seeker.
- **Token-2022 Seeker Genesis Token (SGT):** Verifies official Seeker Genesis group membership (`GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`), metadata pointer, and frozen/active token accounts, tested against real mainnet SGT account bytes.
- **`.skr` Seeker ID:** Resolves a wallet's AllDomains `.skr` main domain in two mainnet reads, verifying both current ownership and expiry against real mainnet account bytes.
- **Native Android Home-Screen Countdown Widget:** Committed local Expo Module (`app/modules/stirps-widget`) with a Kotlin `AppWidgetProvider` (`RemoteViews` `Chronometer`) that ticks down to the next live launch without waking the app and deep-links straight into `stirps://launch/<address>`.
- **Android Launch Reminders:** Schedules local on-device notifications (`expo-notifications`) when launch windows open and close, working reliably even offline.

---

## Architecture & Trust Model

```mermaid
flowchart TD
    Phone["Android / Seeker App<br/>MWA · Seed Vault · Kotlin Widget"]
    Server["Stirps API Server (Node 22 · Railway HTTPS)<br/>CoinGecko Cache · Sniper Board · Mainnet SGT/.skr · Devnet Pass & Faucet"]
    CG["CoinGecko Pro API<br/>(Key stays on server only)"]
    Mainnet["Solana Mainnet RPC<br/>Read-only SGT & .skr checks"]
    Devnet["Solana Devnet<br/>Stirps Anchor Program + Raydium CPMM"]

    Phone -- "HTTPS (no keys on phone)" --> Server
    Phone -- "Direct RPC reads & MWA signed txs" --> Devnet
    Server --> CG
    Server --> Mainnet
    Server -- "Devnet faucet drips" --> Devnet
```

### Mainnet Direct SGT vs. Devnet Pass Builds

Because Seeker Genesis Tokens exist only on Solana Mainnet while hackathon judging runs on Devnet, Stirps builds two clean cluster profiles from the exact same codebase:

| | Mainnet Build (`default` feature) | Devnet Build (`--features devnet`) |
|---|---|---|
| **Seeker Proof** | `commit_direct`: program reads the buyer's Token-2022 SGT mint & token account **directly on chain** | `commit_with_pass`: Ed25519 pass signed by the Stirps server after SIWS + live **mainnet** SGT check (or devnet judge code) |
| **One-per-Phone Enforcement** | On-chain `CommitRecord` PDA seeded by `[launch, sgt_mint]` | Identical on-chain `CommitRecord` PDA `[launch, sgt_mint]` |
| **Pass Code in Binary** | **Compiled out completely** (0 occurrences in mainnet `stirps.so`) | Compiled in for devnet testing |

Both builds are compiled to SBPF v3 and verified against real cloned Raydium CPMM bytecode and real mainnet SGT bytes.

---

## Live on Solana Devnet & Verification

| Resource | Live Devnet Address |
|---|---|
| **Stirps Program (SBPF v3)** | [`muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy`](https://explorer.solana.com/address/muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy?cluster=devnet) |
| **Config PDA** | `8ZZCNi3qzXnEV6H7TNow6CGqc7u3YbVp5z6uy8cs776o` (pass signer `3Y47L6FCtaxbBrodh8GDCAUypePeDSYZJKSpQ1mrw8C3`) |
| **Stirps Fair (`FAIR`)** (live through Dec 31, 2026) | [`EfdeGZjN1V6TZKtpnwF57QxbVPW3LhdqEZ5a982Q1RcM`](https://explorer.solana.com/address/EfdeGZjN1V6TZKtpnwF57QxbVPW3LhdqEZ5a982Q1RcM?cluster=devnet) |
| **Stirps Root (`ROOT`)** (live through Dec 17, 2026) | [`GKxBKuTdUpoi8DyrKLhUEbHZeBCV4kamUNDowBUCLbeq`](https://explorer.solana.com/address/GKxBKuTdUpoi8DyrKLhUEbHZeBCV4kamUNDowBUCLbeq?cluster=devnet) |
| **Stirps Demo (`STPD`)** (full lifecycle, pool open) | [`5kQnutf6nuxwLiJBVCb7btJKFJCKHZRAxX8hSToMCUiA`](https://explorer.solana.com/address/5kQnutf6nuxwLiJBVCb7btJKFJCKHZRAxX8hSToMCUiA?cluster=devnet) |
| **STPD Raydium CPMM Pool** (`0` live LP supply) | [`2J4NacPJ5x2GxbSyh7XeZfJfsYmAE6Po9nixvgcARcxG`](https://explorer.solana.com/address/2J4NacPJ5x2GxbSyh7XeZfJfsYmAE6Po9nixvgcARcxG?cluster=devnet) |
| **Pool-Open & LP-Burn Transaction** | [`6563RhAM49sg…fy5Jrg`](https://explorer.solana.com/tx/6563RhAM49sgt3qUBSRgBhe19jX6n72C93Jx3vjRbHYX4boG6N9hXFjFCjG3ukcpeVrjMGCFUpGWuhsHgyfy5Jrg?cluster=devnet) |
| **Dedicated Devnet Faucet** | [`HzWg2M8kFJGj8ZsnkoveaPh122Ty9cAutPv4NK3pwiSg`](https://explorer.solana.com/address/HzWg2M8kFJGj8ZsnkoveaPh122Ty9cAutPv4NK3pwiSg?cluster=devnet) |

### Automated Test & Security Proof

| Suite | Result |
|---|---|
| `crates/stirps-core` (`no_std`, 0 deps: split math, fuzzing, SGT, pass, mint rules) | **53 / 53 passing** |
| Anchor program host tests (layout fixtures, Raydium constants for mainnet & devnet) | **5 / 5** and **5 / 5 passing** |
| Validator integration suite (real Raydium CPMM bytecode + real mainnet SGT, cloned cluster features) | **Devnet 12 / 12** (33 refusal checks, 51 exact assertions), **Mainnet 2 / 2** |
| `server/` (CoinGecko cache, Sniper Board, SGT, `.skr`, passes, devnet faucet) | **75 / 75 passing** (`tsc` clean) |
| `app/` (instruction byte-for-byte parity vs IDL & validator, decoders, views, widget, alerts) | **131 / 131 passing** (`tsc` + `expo lint` 0 errors/0 warnings) |
| Live devnet readback (`node app/scripts/verify-devnet.ts`) | **All 3 devnet launches + Raydium LP supply = 0 verified live** |
| Secret scans (every APK file + entire git history) | **CLEAN** across `CG_PRO_KEY`, `SEEKER_PASS_SIGNER_SECRET`, `DEVNET_FAUCET_SECRET` |

---

## Demo Video & Links

- **YouTube Demo (2:19):** [Watch on YouTube](https://youtu.be/1Y9FBflZjZ0) (`https://youtu.be/1Y9FBflZjZ0`)
- **X Announcement Thread:** [Read on X](https://x.com/Darkfall_x/status/2132939527455219867)
- **Release APKs:** [**GitHub Release `v0.1.0`**](https://github.com/darkfallX/Stirps/releases/tag/v0.1.0)

**What the demo shows (real on-device Android footage + on-chain devnet txs):**
1. **The sniping problem (0:00 to 0:25):** How launch-block bots take supply in seconds, backed by 100 real Solana launches from the Stirps Sniper Board (`94 of 100` bought in block 0).
2. **How Stirps works (0:26 to 0:59):** Fixed-price commit window, one Seeker Genesis Token per share, equal water-filling split on oversubscription, and Raydium CPMM pool with 100% LP burned.
3. **Live CoinGecko data on phone (1:00 to 1:24):** Live devnet launches priced in USD, Sniper Board, a live Sniper Receipt (`32.3%` in block 0 vs `0%` on Stirps), and honest non-Seeker verification.
4. **Live commit & on-chain refusal (1:25 to 1:48):** Real `0.01 SOL` commit to **Stirps Fair (`FAIR`)** signed in Solflare, followed by a second commit attempt **refused on chain** (`AccountAlreadyInUse (0)`).
5. **Equal split, LP burn & Create Launch (1:49 to 2:07):** **Stirps Demo (`STPD`)** at `140%` demand (`700` max per phone), live Raydium pool with **`LP tokens that exist now: 0` (`VERIFIED`)**, and CoinGecko comparables in Create Launch.
6. **On-chain proof summary (2:08 to 2:19):** Verified Solana devnet transaction signatures and program logs.

---

## Run & Build Locally

Requires **Node 22+** (and Rust + Solana CLI / platform-tools v1.57 for program builds).

```bash
# 1. Server (Node 22 built-ins only, zero runtime npm deps, Dockerfile included)
cp .env.example .env                # fill in secrets locally; never commit .env
cd server && npm install && npm test && npm start

# 2. Mobile App checks
cd app && npm install && npm run typecheck && npx expo lint && npm test

# 3. Rust Core & Anchor Program (WSL/Linux; devnet requires SBPF v3+)
cd crates/stirps-core && cargo test
cd anchor/programs/stirps
cargo-build-sbf --tools-version v1.57 --arch v3 --features devnet --sbf-out-dir ~/scratch/sbf-out/devnet-v3
bash anchor/tests/integration/run.sh devnet
```

**Android Release APKs:**

```bash
cd app && npx expo prebuild --platform android
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon
# Copy app/build/outputs/apk/release/app-release.apk out before building x86_64
./gradlew assembleRelease -PreactNativeArchitectures=x86_64 --no-daemon
```

*Note for Windows builders: point `cmake.dir` in `app/android/local.properties` at a CMake 3.22.1 folder using long-path-aware ninja 1.12.1 and enable Windows `LongPathsEnabled=1`.*

---

## Roadmap: From Hackathon Build to a Live Launchpad

### The problem, measured

Across the last 100 new Solana launches tracked live on the Stirps Sniper Board (CoinGecko Pro data), a median **12.6%** of first-minute buying landed in the launch block, **24.8%** landed in the first 2 seconds, and the **top 3 wallets took 39.7%** of the first minute. Most of that volume is automated bots. Real people arrive seconds later and buy at a worse price.

Stirps fixes this with one rule a bot farm cannot fake: **one equal slot per Seeker phone, enforced on chain.**

### Who it is for

- **Projects** that want a fair start: a real holder base of verified Seeker owners instead of snipers who sell in minutes.
- **Seeker owners** who want early access to new Solana coins at the same fixed price as everyone else, with automatic 100% refunds if a raise misses its minimum.

### What is already built

- Anchor program covering the full launch cycle: commit, equal water-filling split, automatic refunds, stuck-launch fail-safe, Raydium CPMM pool creation, and 100% LP burn.
- Mainnet direct-SGT build (`commit_direct`), tested against real mainnet Seeker Genesis Token bytes with all devnet pass code compiled out.
- Native Android app (`arm64-v8a` + `x86_64`), Kotlin home-screen countdown widget, live CoinGecko-backed backend, and 283 passing automated tests.

### Rollout Plan

| Phase | Target | What ships | How we measure success |
|---|---|---|---|
| 1. Audit & Mainnet | Q1 2027 | Independent smart-contract security audit, custom domain, production release keystore, and mainnet deploy of `commit_direct` | Public audit report with zero open high or critical findings |
| 2. First Partner Launches | Q1 to Q2 2027 | 2 to 3 live fair launches with Solana Seeker community projects and official Solana dApp Store listing | 250+ verified Seeker phones per launch, and stronger 7-day holder retention than comparable sniped launches tracked on the Sniper Board |
| 3. Open Self-Serve Launchpad | Q2 2027 | Self-serve mobile Create flow with configurable multi-day windows, full `.skr` identity display, creator retention dashboard, and push alerts | 10+ independent community launches per month without hands-on onboarding |

### How Stirps sustains itself

A straightforward **1.5% protocol fee on successful raises**, collected automatically on chain when the Raydium pool opens. Failed or refunded launches pay **0%**, keeping incentives aligned with both projects and buyers.

### Why we are building this

Most Solana launches today are won by bots before a real person can tap buy, which pushes everyday mobile users out of the ecosystem. Seeker hardware gives Solana something no other chain has: verifiable one-phone-one-person access. Stirps is built to go from this devnet release through security audit and onto the Solana dApp Store as the default fair-launch home for Seeker communities.

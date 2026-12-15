# Stirps Step-by-Step Walkthrough

This guide walks you through **every screen on the phone** (Part 1) and **every verification command for developers** (Part 2), in plain English. Keep this open side by side as you test.

- **Repo:** https://github.com/darkfallX/Stirps
- **APK Downloads (`v0.1.0`):** https://github.com/darkfallX/Stirps/releases/tag/v0.1.0
- **Demo Video (2:19):** https://youtu.be/1Y9FBflZjZ0
- **Live Server (already built into the APK):** `https://stirps-production.up.railway.app`

---

## Part 1: Tap-by-Tap Phone Walkthrough (5 Minutes)

You do not need a USB cable, a local server, or any API keys. The APK connects straight to the live HTTPS backend over Wi-Fi or mobile data.

### Step 1: Install the APK

Pick the file that matches your device from [**GitHub Release `v0.1.0`**](https://github.com/darkfallX/Stirps/releases/tag/v0.1.0):

- **Solana Seeker or any 64-bit Android phone:** download [`stirps-arm64-v8a.apk`](https://github.com/darkfallX/Stirps/releases/download/v0.1.0/stirps-arm64-v8a.apk) and tap it to install (allow "Install unknown apps" if Android asks).
- **Android Emulator on a laptop (`x86_64`):** download [`stirps-x86_64.apk`](https://github.com/darkfallX/Stirps/releases/download/v0.1.0/stirps-x86_64.apk) and drag-and-drop it onto the emulator window.

Open **Stirps**. You land directly on the **Launches** screen.

---

### Step 2: Set Your Wallet to Solana Devnet

Everything in this hackathon build runs on **Solana Devnet** (free test SOL, zero real money at risk).

- **On a Solana Seeker phone:** make sure Seed Vault / your Solana wallet is switched to **Devnet**.
- **On a regular Android phone or emulator:** install **Solflare** or **Phantom** from Google Play, create or open a test wallet, and switch its network to **Devnet**:
  - **Solflare:** tap Settings (gear icon) -> **General** -> **Network** -> **Devnet**.
  - **Phantom:** tap your profile icon -> **Settings** -> **Developer Settings** -> turn on **Testnet Mode** -> select **Solana Devnet**.

*Good to know for Solflare:* because Stirps identifies itself with its GitHub repo URL (`github.com/darkfallX/Stirps`), Solflare shows a yellow **"Unknown site"** box the first time you sign. Toggle **"I trust this site"** on and slide to approve.

---

### Step 3: Connect Your Wallet & Verify Your Mode

1. Tap the **Profile** tab at the bottom right.
2. Tap **Connect wallet**, pick your wallet (Seed Vault, Solflare, or Phantom), and approve the connection.
3. Look at the **Seeker status** card:
   - **If you are on a real Solana Seeker:** Stirps reads your real mainnet **Seeker Genesis Token** automatically and displays **`Seeker #N`** (plus your `.skr` Seeker ID if your wallet has one). You are ready to commit as a verified Seeker.
   - **If you are testing on a regular Android phone or emulator:** Stirps honestly tells you **`No Seeker Genesis Token found on mainnet`**. Scroll one card down to **Judge pass**, pick any devnet code below at random, and tap **Use judge pass**:

     | Devnet Judge Codes | |
     |---|---|
     | `judge-StirpsDemo01` | `judge-StirpsDemo07` |
     | `judge-StirpsDemo02` | `judge-StirpsDemo08` |
     | `judge-StirpsDemo03` | `judge-StirpsDemo09` |
     | `judge-StirpsDemo04` | `judge-StirpsDemo10` |
     | `judge-StirpsDemo05` | `judge-StirpsDemo12` |

     *Note: Judge codes work on devnet only and are compiled out of the mainnet program completely. Each code acts as one phone per launch. Pick any code at random: if your first commit says `Refused on chain`, another tester already used that code on this launch. Switch to a different code in Profile and retry. Judges: 24 additional private devnet codes are included in the submission notes if the public codes above are already used on this launch.*

4. **Fund your devnet wallet in one tap:** right inside the **Wallet** card on **Profile**, tap **`Get 0.15 devnet SOL`**. Wait ~3 seconds and your devnet balance updates to `0.15 SOL` automatically (no external faucet needed).

---

### Step 4: Commit to a Live Fair Launch

1. Tap the **Launches** tab at the bottom left.
2. Under **Live**, tap **Stirps Fair (`FAIR`)** (open through **Dec 31, 2026**).
3. Tap the black **`Commit to launch`** button.
4. Pick **`0.01 SOL`** (top row, `100 FAIR`, `1/10` of the per-phone cap).
5. Check the **"You will sign"** summary box:
   - **Deposit:** `0.01 SOL` plus live USD price from CoinGecko
   - **Coins:** `100 FAIR`
   - **Pass:** `Seeker verified` (on Seeker) or `Judge pass · devnet · not a Seeker` (with a judge code)
   - **Sent to:** `Program SOL vault`
   - **Rent + fee:** `0.000675 SOL` (account rent comes back after claim)
6. Tap **`Commit 0.01 SOL`**. Your wallet opens twice:
   - **Prompt 1 (Sign in):** proves you own the wallet (`github.com/darkfallX/Stirps`). Moves zero funds. Approve it.
   - **Prompt 2 (Confirm transaction):** sends `0.01 SOL` into the Stirps program vault. In Solflare, toggle **"I trust this site"** if shown, then slide to approve.
7. **What you should see:** a green **`Confirmed`** receipt with your transaction signature and an **`Open on Solana Explorer`** button, plus a **`Your position`** card (`0.01 SOL`, `100 FAIR`, `Level 1/10`).

---

### Step 5: Prove Anti-Sybil Enforcement (Try a Second Commit)

Right below your confirmed position on **Stirps Fair**, look at the **`Committed · 1 per phone`** card.

1. Tap **`Try a second commit (refused on chain)`**.
2. Approve the wallet prompt (even if your wallet warns that simulation failed, slide to approve so Solana itself processes and rejects it).
3. **What you should see:** a red **`Refused on chain`** (`REFUSED`) card showing:
   - `This phone already committed to this launch`
   - `Program error AccountAlreadyInUse (0)`
   - **`Open refusal on Explorer`** button: tap it to see the real failed devnet transaction where the Anchor program rejected the duplicate `[launch, sgt_mint]` commit account.

---

### Step 6: Inspect an Oversubscribed Split & Verified Raydium LP Burn

To see what happens after a launch window closes and demand beats supply:

1. Go back to **Launches** and tap the **Ended** tab.
2. Tap **Stirps Demo (`STPD`)**.
3. Look at the top summary:
   - **Phones:** `3`
   - **Fill:** `140%` (`1.40x demand`)
   - **Final equal share:** `700 STPD` (big buyers who asked for `1,000` were capped at `700` and got their extra SOL refunded automatically; smaller buyers kept 100% of what they asked for).
4. Tap **`View coin tracker`**.
5. Scroll to check the live on-chain Raydium CPMM pool opened by the Stirps program:
   - **Price in the pool now:** `0.0001 SOL` (`0.0% vs launch`)
   - **Pool reserves:** `0.12 SOL` and `1,200 STPD`
   - **Liquidity locked permanently:** green **`VERIFIED`** badge
   - **LP tokens burned at open:** `379,473,219`
   - **LP tokens that exist now:** **`0`** (zero LP exists, so liquidity can never be pulled)
   - Tap **`Inspect pool on Explorer`** to verify the Raydium pool and LP mint supply directly on Solana Explorer.

---

### Step 7: Explore the Live CoinGecko Sniper Board

1. Tap the **Sniper Board** tab at the bottom.
2. At the top, read the live median stats across the last 100 newly created Solana pools (powered by CoinGecko Pro API):
   - **Launch block:** median share bought in the exact creation block (block 0)
   - **First 2 s:** median share bought in the first 2 seconds
   - **Top 3 wallets:** median share taken by the 3 largest early buyers
3. Try the sort chips (`Newest`, `Block 0`, `Top 3`, `Graduated`).
4. Tap any token card to open its **Sniper receipt**:
   - At the top: the visual **Speed Bar** and 3 headline stat tiles.
   - Right underneath: **`The same launch on Stirps`**, comparing that real launch's block-0 and top-3 concentration side by side against **`0%`** and **`One fixed price`** on Stirps.
   - Scroll down for the full first-60-second ledger, top 10 early buyers (each tappable to Solana Explorer), and **`View live coin data`** for full CoinGecko price chart, liquidity, volume, holders, and mint/freeze checks.

---

### Step 8: Check Creator Launch Flow, Reminders & Home-Screen Widget

1. **Create Launch (`Create` tab):**
   - At the top, **`Price against real launches`** shows live CoinGecko medians (`Median FDV`, `Liquidity`, `24h volume`) right above your calculated launch FDV so projects price fairly.
   - Toggle between **`New coin`** (mints a safe fixed-supply Token-2022 coin with no mint/freeze authority and creates the fair launch in **one single transaction**) and **`Existing mint`**.
2. **Launch Reminders:**
   - Open any live or upcoming launch and tap the outlined **`Remind me`** button to schedule a local Android notification for when the commit window closes (works even offline).
3. **Android Home-Screen Countdown Widget:**
   - Go to your Android home screen, long-press empty space -> tap **Widgets** -> find **Stirps** -> drag the countdown widget onto your home screen. It counts down live to the next launch and opens straight into that launch when tapped.

---

## Part 2: Step-by-Step Developer & Code Walkthrough

Everything in this repo can be inspected and verified from scratch.

### How the Repo Is Organized

| Folder | What It Does | Key Details |
|---|---|---|
| `crates/stirps-core/` | Pure Rust math & verification library | `no_std`, zero dependencies. Equal water-filling split (`C*`), pool reserve math, vesting math, Token-2022 SGT checks, Ed25519 pass checks, fixed-supply mint checks. |
| `anchor/` | Solana Anchor on-chain program | Compiled to SBPF v3 (`muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy`). Mainnet build (`default`) checks SGT directly on chain and compiles out `commit_with_pass`. Devnet build (`--features devnet`) supports verified passes. |
| `server/` | Node 22 HTTPS backend | Zero runtime npm dependencies (`node:http`, `node:sqlite`, `node:crypto`). Proxies & caches CoinGecko Pro API, computes Sniper Board receipts, reads mainnet SGT + `.skr`, signs devnet passes, runs devnet faucet. |
| `app/` | Native Android app (Expo 58 + RN 0.88) | Official Solana Mobile template (`@wallet-ui/react-native-kit`), direct Anchor instruction builders + parity tests, local Kotlin widget module (`app/modules/stirps-widget`). |

---

### Verification 1: Read Live On-Chain State Right Now (No Setup Needed)

Verify all 3 devnet launches (`FAIR`, `ROOT`, `STPD`) and confirm the live Raydium CPMM pool LP supply equals `0` directly from Solana Devnet RPC:

```bash
cd app
npm install
node scripts/verify-devnet.ts
```

Verify the live Railway backend directly from your terminal:

```bash
curl -s https://stirps-production.up.railway.app/health
curl -s https://stirps-production.up.railway.app/api/prices
curl -s https://stirps-production.up.railway.app/api/sniper-board
```

---

### Verification 2: Run All 283 Automated Tests

#### 1. Mobile App (131 tests + TypeScript + Expo Lint)

```bash
cd app
npm install
npm run typecheck
npx expo lint
npm test
```

What this verifies: byte-for-byte parity between every mobile instruction builder and the Anchor IDL/validator, binary account decoders, equal-split preview math, Sniper Board view logic, Create Launch validation, widget data, and notification scheduling.

#### 2. Backend Server (75 tests + TypeScript)

```bash
cd server
npm install
npx tsc --noEmit
npm test
```

What this verifies: CoinGecko Pro caching, rate limiting, in-flight deduplication, stale fallback, Sniper Board block-0/first-2s trade paging and graduation filtering, real mainnet SGT & `.skr` account decoding, single-use SIWS challenges, devnet pass signing, mainnet pass refusal, and devnet faucet rate limits.

#### 3. Pure Rust Core (53 tests, including fuzzing)

```bash
cd crates/stirps-core
cargo test
```

What this verifies: equal water-filling split invariants across randomized demand profiles, Raydium CPMM pool sizing, vesting schedules, frozen mainnet SGT account verification, and Ed25519 pass domain separation.

#### 4. Anchor Program Host + Real-Raydium Validator Integration Suite (24 tests)

Requires WSL/Linux with Rust and Solana platform-tools `v1.57` (devnet requires SBPF v3):

```bash
# Host unit tests (5 mainnet + 5 devnet)
cd anchor/programs/stirps
cargo test
cargo test --features devnet

# Build both SBPF v3 binaries (mainnet compiles out commit_with_pass completely)
cargo-build-sbf --tools-version v1.57 --arch v3 --sbf-out-dir /tmp/stirps-sbf/mainnet
cargo-build-sbf --tools-version v1.57 --arch v3 --features devnet --sbf-out-dir /tmp/stirps-sbf/devnet

# Full local validator integration tests against real cloned Raydium CPMM bytecode
# (12 devnet tests with 33 refusal checks + 2 mainnet direct-SGT tests)
cd ../../..
bash anchor/tests/integration/run.sh devnet
bash anchor/tests/integration/run.sh mainnet
```

---

### Verification 3: Run the Server Locally (Optional)

```bash
cp .env.example .env
# Add your CoinGecko Pro key (CG_PRO_KEY) in .env. Never commit .env.
cd server
npm install
npm start
# Server listens on http://127.0.0.1:8787 (or PORT if set)
```

To add local devnet judge codes:

```bash
cd server
npm run judge:add -- judge-MyTestCode01 "local test"
```

---

### Verification 4: Build Both Android Release APKs from Source

Requires Android SDK, JDK 17+, and Node 22+:

```bash
cd app
npm install
npx expo prebuild --platform android
cd android

# 1. Phone APK (arm64-v8a)
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon
cp app/build/outputs/apk/release/app-release.apk ../../stirps-arm64-v8a.apk

# 2. Emulator APK (x86_64)
./gradlew assembleRelease -PreactNativeArchitectures=x86_64 --no-daemon
cp app/build/outputs/apk/release/app-release.apk ../../stirps-x86_64.apk
```

*Windows builders:* set `LongPathsEnabled=1` in Windows and point `cmake.dir` in `app/android/local.properties` to a CMake 3.22.1 folder using ninja 1.12.1 so long `.cxx` paths for `react-native-reanimated` compile cleanly.

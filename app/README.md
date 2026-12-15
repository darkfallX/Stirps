# Stirps app (Android)

The Stirps phone app: one equal share per Seeker phone, at one fixed price.

Scaffolded from the official Solana Mobile template `solana-mobile/templates`
`mobile/expo-kit-anchor` (commit `44efac7`, 2026-12-01). The on-chain program
lives in the repo root `anchor/`, not here.

## Run on a phone

1. Start the server: `cd ../server && npm start` (listens on `:8787`).
2. Connect the phone over USB and run `adb reverse tcp:8787 tcp:8787`.
3. `npm install`, then `npm run android`.

The server URL defaults to `http://127.0.0.1:8787` and can be changed in
Profile (or with `EXPO_PUBLIC_API_URL`). The app never holds an API key: all
CoinGecko data comes through the server.

## Checks

```sh
npm run typecheck   # tsc --noEmit
npm test            # Node's test runner: src/lib/format.test.ts, src/lib/api.test.ts
npm run lint:check  # expo lint
npx expo prebuild --platform android --no-install
```

## Icons

`node scripts/make-icons.mjs` regenerates `assets/images/*` (no dependencies).

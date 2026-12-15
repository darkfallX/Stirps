// Entry point: loads config, opens the database, starts HTTP and the Sniper Board poller.
import { createServer } from 'node:http';
import { createServerApp } from './app.ts';
import { makeCoinGecko } from './coingecko.ts';
import { openDb } from './db.ts';
import { loadConfig, loadDotEnv, redact } from './env.ts';
import { addJudgeCode, makePassSigner } from './pass.ts';
import { makeRpc } from './sgt.ts';

loadDotEnv();
const config = loadConfig();
const db = openDb(config.dbPath);
const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${redact(msg, [config.coingecko?.key])}`);

const signer = makePassSigner(config.passSignerSeed);
if (config.cluster !== 'mainnet') {
  for (const [i, code] of config.devnetJudgeCodes.entries()) addJudgeCode(db, code, `env-${i + 1}`, Date.now());
}

const app = createServerApp({
  config,
  db,
  cg: makeCoinGecko({ db, config: config.coingecko }),
  signer,
  mainnetRpc: makeRpc(config.solanaMainnetRpc),
  devnetRpc: makeRpc(config.solanaDevnetRpc),
  log,
});

createServer((req, res) => void app.nodeHandler(req, res)).listen(config.port, () => {
  log(`stirps server on :${config.port} cluster=${config.cluster} program=${config.programId}`);
  log(`coingecko configured: ${config.coingecko ? 'yes' : 'no'}`);
  // Only the public key is ever printed.
  log(`devnet faucet: ${config.faucetSeed ? 'configured' : 'off (set DEVNET_FAUCET_SECRET)'}`);
  log(`pass signer public key: ${signer.publicKey}${signer.ephemeral ? ' (EPHEMERAL, devnet testing only; set SEEKER_PASS_SIGNER_SECRET)' : ''}`);
});

if (config.coingecko && config.sniperPollMs > 0) {
  const tick = () =>
    app
      .runSniper()
      .then((r) => r && log(`sniper: ${r.analyzed}/${r.picked} analyzed from ${r.candidates} candidates, ${r.refreshed} prices refreshed`))
      .catch((e: unknown) => log(`sniper cycle failed: ${e instanceof Error ? e.message : 'error'}`));
  setTimeout(tick, 2_000);
  setInterval(tick, config.sniperPollMs).unref();
}

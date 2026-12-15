// Live smoke test against CoinGecko Pro through the server's own code.
// Prints ONLY real market data and Sniper Receipts. Never prints .env values,
// the API header, or the key: the key stays inside makeCoinGecko.
import { createServerApp } from '../src/app.ts';
import { makeCoinGecko } from '../src/coingecko.ts';
import { openDb } from '../src/db.ts';
import { loadConfig, loadDotEnv, redact } from '../src/env.ts';
import { makePassSigner } from '../src/pass.ts';
import { makeRpc } from '../src/sgt.ts';
import { rowToReceipt } from '../src/sniper.ts';

loadDotEnv();
const config = { ...loadConfig({ ...process.env, DB_PATH: ':memory:' }), sniperPollMs: 0 };
const secrets = [config.coingecko?.key];
const say = (s: string) => console.log(redact(s, secrets));

if (!config.coingecko) {
  say('CoinGecko is not configured (CG_PRO_KEY / CG_BASE / CG_HEADER missing). Nothing to smoke-test.');
  process.exit(1);
}

const db = openDb(':memory:');
const cg = makeCoinGecko({ db, config: config.coingecko });
const app = createServerApp({ config, db, cg, signer: makePassSigner(null), mainnetRpc: makeRpc(config.solanaMainnetRpc), log: say });

const t0 = Date.now();
const prices = await app.handle({ method: 'GET', path: '/api/prices' });
const p = prices.body as { sol?: { usd: number | null; change24hPct: number | null }; usdc?: { usd: number | null }; attribution?: string; fetchedAt?: number };
say(`GET /api/prices -> HTTP ${prices.status}`);
if (prices.status !== 200) {
  say(JSON.stringify(prices.body));
  process.exit(1);
}
say(`  SOL  $${p.sol?.usd}  (24h ${p.sol?.change24hPct?.toFixed(2)}%)`);
say(`  USDC $${p.usdc?.usd}`);
say(`  ${p.attribution} · fetched ${new Date(p.fetchedAt ?? 0).toISOString()}`);

say('\nSniper Board: one live cycle (limit 3, 10 pages of new pools + trending, pools 90s to 6h old)...');
const cycle = await app.runSniper({ limit: 3, pages: 10 });
say(`  ${JSON.stringify(cycle)}`);

const rows = (db.prepare('SELECT * FROM sniper_pools ORDER BY analyzed_at DESC').all() as Array<Record<string, number | string | null>>).map((r) =>
  rowToReceipt(r, true),
);
for (const r of rows) {
  const f = r.first60s;
  say(`\n  ${r.name ?? '?'} (${r.symbol ?? '?'}) on ${r.dex ?? '?'}${r.graduated ? ' · graduated' : ''} · ${r.poolKind} pool`);
  if (r.poolKind === 'migration') {
    say('    graduation destination pool: its first trades are the migration, so no first-60s numbers (kept off the board)');
    continue;
  }
  say(`    pool ${r.pool}`);
  say(`    created ${r.poolCreatedAt ? new Date(r.poolCreatedAt).toISOString() : 'unknown'}`);
  say(`    first 60s: ${f.buys} buys by ${f.uniqueBuyers} wallets, $${f.volumeUsd}`);
  say(`    top-1 wallet ${f.top1SharePct ?? 'n/a'}% · top-3 ${f.top3SharePct ?? 'n/a'}% · top-10 ${f.top10SharePct ?? 'n/a'}% of buy volume`);
  const fb = r.firstBlock;
  say(
    fb
      ? `    launch block ${fb.block}: ${fb.buys} buys by ${fb.uniqueBuyers} wallets, $${fb.volumeUsd} = ${fb.sharePct ?? 'n/a'}% of first-minute buy volume`
      : '    launch block: n/a (no block number from CoinGecko)',
  );
  const f2 = r.first2s;
  say(f2 ? `    first 2 s: ${f2.buys} buys by ${f2.uniqueBuyers} wallets, $${f2.volumeUsd} = ${f2.sharePct ?? 'n/a'}% of first-minute buy volume` : '    first 2 s: n/a');
  say(`    reached first trade: ${r.reachedFirstTrade} · now $${r.currentPriceUsd ?? 'n/a'} (${r.changeSinceFirstTradePct ?? 'n/a'}% since first trade) · liquidity $${r.liquidityUsd ?? 'n/a'}`);
  const top = r.topBuyers?.[0];
  if (top) say(`    biggest early buyer ${top.wallet.slice(0, 6)}…${top.wallet.slice(-4)}: ${top.buys} buys, $${top.volumeUsd} (${top.sharePct}%)`);
}

const board = await app.handle({ method: 'GET', path: '/api/sniper-board' });
say(`\nGET /api/sniper-board -> HTTP ${board.status} · summary ${JSON.stringify((board.body as { summary: unknown }).summary)}`);
say(`CoinGecko calls made: ${cg.stats.calls} (cache hits ${cg.stats.cacheHits}, deduped ${cg.stats.deduped}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

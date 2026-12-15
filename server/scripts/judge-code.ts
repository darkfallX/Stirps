// Adds a devnet judge code to the server's SQLite DB (stored as sha256 only).
//
//   npm run judge:add -- "Judge A"            -> generates a random code, prints it once
//   npm run judge:add -- "Judge A" my-code-123 -> stores the code you chose
//
// Give each judge their own code: one code acts like one phone, so a second
// commit with the same code is refused on chain (that's the demo).
import { openDb } from '../src/db.ts';
import { loadConfig, loadDotEnv } from '../src/env.ts';
import { addJudgeCode, newJudgeCode } from '../src/pass.ts';

loadDotEnv();
const config = loadConfig();
if (config.cluster === 'mainnet') {
  console.error('Refusing: judge codes exist only for devnet (CLUSTER=mainnet).');
  process.exit(1);
}

const [label, given, maxUsesArg] = process.argv.slice(2);
if (!label) {
  console.error('usage: npm run judge:add -- "<label>" [code] [maxUses]');
  process.exit(1);
}
const code = given ?? newJudgeCode();
const maxUses = maxUsesArg ? Number(maxUsesArg) : 50;
const db = openDb(config.dbPath);
addJudgeCode(db, code, label, Date.now(), maxUses);

console.log(`Judge code added for "${label}" (devnet, max ${maxUses} passes). Only its hash is stored.`);
console.log(`Code (shown once, give it to the judge): ${code}`);

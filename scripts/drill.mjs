// Usage: npm run drill [-- --out <folder>] [-- --no-http]
// Proves a restore works before it is needed: backs up the real store, restores that backup into a separate scratch
// store, compares everything, starts the real server on it, then removes the scratch data. The real store is only read.
import { resolve } from 'node:path';
import { runDrill, writeDrillReport } from '../lib/drill.mjs';
import { loadDotEnv } from '../lib/env.mjs';

loadDotEnv();

const usage = 'Usage: npm run drill [-- --out <folder>] [-- --no-http]';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
if (outIndex >= 0 && !args[outIndex + 1]) {
  console.error(usage);
  process.exit(2);
}
const unknown = args.filter((arg, index) => !['--no-http', '--out'].includes(arg) && args[index - 1] !== '--out');
if (unknown.length) {
  console.error(`Unknown option: ${unknown.join(' ')}\n${usage}`);
  process.exit(2);
}

const root = resolve(outIndex >= 0 ? args[outIndex + 1] : 'backups');
const now = new Date();
const result = await runDrill({ root, report: console.log, httpChecks: !args.includes('--no-http'), now });
const path = await writeDrillReport(root, now, result.text);
console.log(`\nReport saved to ${path}`);
process.exitCode = result.ok ? 0 : 1;

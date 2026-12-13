// Usage: node scripts/local-mongo.mjs start
// Starts the MongoDB that lives in .data/mongo-runtime when MONGODB_URI points at this computer and it is not running.
// Used by start-dev.cmd and restore-drill.cmd, so one double-click is enough.
import { loadDotEnv, projectRoot } from '../lib/env.mjs';
import { LocalMongoError, ensureLocalMongo } from '../lib/local-mongo.mjs';

loadDotEnv();

const messages = {
  unset: 'No MONGODB_URI is set, so the local data file is used. No database needs to start.',
  remote: 'MONGODB_URI points at another computer, so there is nothing to start here.',
  running: 'MongoDB is already running.',
  started: 'MongoDB started.',
};

try {
  if (process.argv[2] !== 'start') throw new LocalMongoError('Usage: node scripts/local-mongo.mjs start');
  console.log(messages[await ensureLocalMongo({ root: projectRoot, report: console.log })]);
} catch (error) {
  console.error(error instanceof LocalMongoError ? `Error: ${error.message}` : error);
  process.exitCode = 1;
}

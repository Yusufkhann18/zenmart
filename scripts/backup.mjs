// Usage (from the project folder):
//   npm run backup [-- --out <folder>]          save the store and uploaded images to backups/zenmart-<time>/
//   npm run backup:verify -- <backup folder>    check the files, then rehearse a restore into a temporary store
//   npm run restore -- <backup folder> [--force] replace the configured store and images with a backup
// The store is the one chosen by MONGODB_URI / ZENMART_DATA_FILE, exactly as when the server starts.
import { loadDotEnv } from '../lib/env.mjs';
import {
  BackupError, LARGE_STORE_BYTES, createBackup, rehearseRestore, restoreBackup, verifyBackup,
} from '../lib/backup.mjs';
import { closeStore } from '../lib/store.mjs';

loadDotEnv();

function summary({ counts }) {
  return `${counts.products} products, ${counts.members} accounts, ${counts.orders} orders, `
    + `${counts.inquiries} messages, ${counts.images} images`;
}

function printWarnings(manifest) {
  if (manifest.missingImages?.length) {
    console.warn(`Warning: ${manifest.missingImages.length} product image(s) are used by products but missing from the `
      + `upload folder: ${manifest.missingImages.join(', ')}`);
  }
  if (manifest.storeBytes > LARGE_STORE_BYTES) {
    console.warn(`Warning: the store is ${(manifest.storeBytes / 1024 / 1024).toFixed(1)} MiB. MongoDB allows 16 MiB `
      + 'for the whole store, so plan to move orders into their own collection soon.');
  }
}

async function main([command, ...args]) {
  const force = args.includes('--force');
  const outIndex = args.indexOf('--out');
  const root = outIndex === -1 ? undefined : args[outIndex + 1];
  const positional = args.filter((arg, index) => !arg.startsWith('--') && (outIndex === -1 || index !== outIndex + 1));

  if (command === 'create') {
    if (outIndex !== -1 && !root) throw new BackupError('Give a folder after --out.');
    const { directory, manifest } = await createBackup(root ? { root } : {});
    console.log(`Backup saved to ${directory}`);
    console.log(`Contains ${summary(manifest)} (sign-in sessions are not saved).`);
    printWarnings(manifest);
    console.log('This folder holds customer data. Keep it private and copy it to a second place.');
    return;
  }
  if (command === 'verify' || command === 'restore') {
    if (positional.length !== 1) throw new BackupError(`Usage: npm run ${command === 'verify' ? 'backup:verify' : 'restore'} -- <backup folder>`);
    if (command === 'verify') {
      const { manifest } = await verifyBackup(positional[0]);
      await rehearseRestore(positional[0]);
      console.log(`The backup is complete and a test restore matched it exactly (${summary(manifest)}).`);
      printWarnings(manifest);
      return;
    }
    const result = await restoreBackup(positional[0], { force });
    console.log(`Restored ${summary(result.manifest)}.`);
    console.log(`Images copied: ${result.copied}, already present: ${result.unchanged}.`);
    if (result.safetyBackup) console.log(`The previous contents were saved to ${result.safetyBackup.directory}`);
    console.log('Everyone has to sign in again, because sign-in sessions are not part of a backup.');
    return;
  }
  throw new BackupError('Usage: npm run backup | npm run backup:verify -- <folder> | npm run restore -- <folder> [--force]');
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof BackupError ? `Error: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeStore();
}

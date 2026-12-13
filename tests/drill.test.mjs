import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyBackup } from '../lib/backup.mjs';
import { SCRATCH_PREFIX, runDrill, writeDrillReport } from '../lib/drill.mjs';
import { closeStore, readDatabase, useMongoDriver } from '../lib/persistence.mjs';
import { createFakeMongo } from './helpers/fake-mongo.mjs';
import { startTestStore } from './helpers/http-store.mjs';
import { populateShop } from './helpers/shop.mjs';

const databaseName = 'zenmart_fake';
const password = 's3cret-drill-pass';
const connectionString = `mongodb://drill-user:${password}@fake.test:27017/zenmart`;

// Gives the drill its own temporary folder, so a test can prove that nothing is left behind.
async function isolateTemporaryFiles(context) {
  const folder = await mkdtemp(join(tmpdir(), 'zenmart-drill-test-'));
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = folder;
  context.after(async () => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    await rm(folder, { recursive: true, force: true });
  });
  return folder;
}

async function openMongoShop(context, fake) {
  await closeStore();
  useMongoDriver(async () => fake.driver);
  context.after(async () => {
    await closeStore();
    useMongoDriver();
  });
  const store = await startTestStore(context, {
    environment: { MONGODB_URI: connectionString, MONGODB_DB: databaseName, ZENMART_SEED_DEMO: '0' },
  });
  return { store, ...(await populateShop(store)) };
}

const outcomes = (result) => Object.fromEntries(result.steps.map(({ name, ok }) => [name, ok]));

test('the drill passes on a shop that is in use, serves the restored data through a real server and leaves the real store alone', { timeout: 120_000 }, async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_SEED_DEMO: '0' } });
  const { photoCamera } = await populateShop(store);
  const temporary = await isolateTemporaryFiles(context);
  const before = await readDatabase();
  const uploads = await readdir(process.env.ZENMART_PRODUCT_UPLOAD_DIR);
  const reported = [];

  const result = await runDrill({ root: join(store.directory, 'backups'), report: (line) => reported.push(line) });

  assert.equal(result.ok, true, result.text);
  assert.equal(result.source, 'file');
  assert.deepEqual(result.steps.filter(({ ok }) => ok !== true), []);
  const names = result.steps.map(({ name }) => name);
  assert.ok(names.some((name) => name.startsWith('Start the real server on the restored store')));
  assert.ok(names.some((name) => name.startsWith('A production server on a new database starts empty')));
  assert.match(result.text, /RESULT: PASSED \(10 passed, 0 failed\)/);
  assert.deepEqual(reported.join('\n') + '\n', result.text);

  // The real store and its images are exactly as they were, and the drill's own backup is a good one.
  assert.deepEqual(await readDatabase(), before);
  assert.deepEqual(await readdir(process.env.ZENMART_PRODUCT_UPLOAD_DIR), uploads);
  const kept = await verifyBackup(result.backup.directory);
  assert.equal(kept.manifest.counts.images, 1);
  assert.ok(kept.contents.has(`uploads/${photoCamera.image.split('/').pop()}`));
  // Scratch data is gone.
  assert.deepEqual(await readdir(temporary), []);

  const path = await writeDrillReport(join(store.directory, 'backups'), new Date('2026-12-13T10:00:00Z'), result.text);
  assert.match(path, /drill-20261213-100000\.txt$/);
});

test('on MongoDB the drill works in throwaway collections, drops them, and never writes to the real one', { timeout: 120_000 }, async (context) => {
  const fake = createFakeMongo();
  const { store } = await openMongoShop(context, fake);
  const temporary = await isolateTemporaryFiles(context);
  const realDocument = fake.document(databaseName);
  const updatesBefore = fake.state.updates;

  const result = await runDrill({ root: join(store.directory, 'backups'), httpChecks: false });

  assert.equal(result.ok, true, result.text);
  assert.equal(result.source, 'mongo');
  assert.deepEqual(result.steps.filter(({ ok }) => ok !== true), []);
  assert.match(result.text, /RESULT: PASSED \(8 passed, 0 failed\)/);
  assert.match(result.text, /stored once each, revision \+10/);
  assert.match(result.text, /refused without --force/);

  // Only the throwaway collections were used: the real document is byte for byte what it was.
  assert.deepEqual(fake.document(databaseName), realDocument);
  assert.deepEqual(fake.collections(databaseName), ['store']);
  assert.ok(fake.state.updates > updatesBefore, 'the drill wrote to its scratch collections');
  assert.deepEqual(await readdir(temporary), []);
  // The report is shared, so it holds no connection string or password.
  assert.doesNotMatch(result.text, new RegExp(`${password}|drill-user|fake\\.test`));
  assert.equal(process.env.MONGODB_URI, connectionString);
  assert.equal(process.env.MONGODB_COLLECTION, undefined);
});

test('the drill fails, and says where, when the restored store differs from the backup', { timeout: 120_000 }, async (context) => {
  // Damage every write that lands in a scratch collection, the way a faulty restore or database would.
  const fake = createFakeMongo({
    onWrite: ({ collection, document }) => {
      if (collection.startsWith(SCRATCH_PREFIX) && document.data?.products?.length) document.data.products.pop();
    },
  });
  const { store } = await openMongoShop(context, fake);

  const result = await runDrill({ root: join(store.directory, 'backups'), httpChecks: false });

  assert.equal(result.ok, false);
  const outcome = outcomes(result);
  assert.equal(outcome['Restore the backup into a separate scratch store'], true);
  assert.equal(outcome['Compare the restored data and images with the backup'], false);
  assert.equal(outcome[`Write 10 changes at the same time and lose none`], null);
  assert.match(result.text, /FAIL  Compare the restored data and images with the backup - The restored store differs from the backup in: products/);
  assert.match(result.text, /RESULT: FAILED \(\d+ passed, 1 failed, 2 skipped\)/);
  // Even after a failure the scratch collections are removed.
  assert.deepEqual(fake.collections(databaseName), ['store']);
});

test('when MongoDB cannot be reached the drill says so, shows the cause and never prints the password', { timeout: 120_000 }, async (context) => {
  const fake = createFakeMongo();
  const { store } = await openMongoShop(context, fake);
  await closeStore();
  fake.state.reachable = false;

  const result = await runDrill({ root: join(store.directory, 'backups'), httpChecks: false });

  assert.equal(result.ok, false);
  assert.equal(outcomes(result)['Read the real store'], false);
  assert.match(result.text, /MongoDB is unavailable/);
  assert.match(result.text, /ECONNREFUSED/);
  assert.doesNotMatch(result.text, new RegExp(password));
  assert.match(result.text, /Remove the scratch data/);
  assert.equal(outcomes(result)['Remove the scratch data'], true);
});

test('the drill refuses to run against a real collection that looks like one of its own', { timeout: 60_000 }, async (context) => {
  const fake = createFakeMongo();
  const { store } = await openMongoShop(context, fake);
  context.after(() => { delete process.env.MONGODB_COLLECTION; });
  await closeStore();
  process.env.MONGODB_COLLECTION = `${SCRATCH_PREFIX}real`;

  const result = await runDrill({ root: join(store.directory, 'backups'), httpChecks: false });

  assert.equal(result.ok, false);
  assert.match(result.text, /must not start with zenmart_drill_/);
  // The drill stopped before touching MongoDB again, so no collection was created.
  assert.deepEqual(fake.collections(databaseName), ['store']);
});

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBackup, rehearseRestore, restoreBackup, verifyBackup } from '../lib/backup.mjs';
import { closeStore, readDatabase, useMongoDriver } from '../lib/persistence.mjs';
import { createFakeMongo } from './helpers/fake-mongo.mjs';
import { startTestStore } from './helpers/http-store.mjs';
import { orderPayload, stockOf } from './helpers/orders.mjs';
import { populateShop } from './helpers/shop.mjs';

// These tests run Zenmart's own MongoDB code against an in-memory stand-in for the driver. They check the store's
// logic (seeding, revisions, retries, restore); they cannot prove that a real MongoDB server behaves the same way.
async function openMongoShop(context, { database = 'zenmart_fake', fake = createFakeMongo(), environment = {} } = {}) {
  await closeStore();
  useMongoDriver(async () => fake.driver);
  context.after(async () => {
    await closeStore();
    useMongoDriver();
  });
  const store = await startTestStore(context, {
    environment: { MONGODB_URI: 'mongodb://fake.test/zenmart', MONGODB_DB: database, ZENMART_SEED_DEMO: '0', ...environment },
  });
  return { store, fake };
}

async function useDatabase(name) {
  await closeStore();
  process.env.MONGODB_DB = name;
}

test('with MONGODB_URI the whole store lives in one revisioned MongoDB document, not in the data file', async (context) => {
  const { store, fake } = await openMongoShop(context);

  const health = await store.request('/api/health');
  assert.deepEqual(await health.json(), { status: 'ok', storage: 'mongo' });
  assert.equal(fake.document('zenmart_fake').revision, 0);

  const admin = await store.openAdmin();
  const camera = await store.createProduct(admin, { stock: 3 });
  const stored = fake.document('zenmart_fake');
  assert.equal(stored.revision, fake.state.updates);
  assert.ok(stored.revision >= 2);
  assert.deepEqual(stored.data.products.map(({ id }) => id), [camera.id]);
  assert.equal(stored.data.members[0].role, 'ADMIN');
  await assert.rejects(readFile(process.env.ZENMART_DATA_FILE), { code: 'ENOENT' });

  const [options] = fake.state.connectOptions;
  assert.equal(options.writeConcern.w, 'majority');
  assert.equal(options.readPreference, 'primary');
});

test('simultaneous orders for the last items never oversell, thanks to revision checks and retries', { timeout: 30_000 }, async (context) => {
  const { store, fake } = await openMongoShop(context);
  const admin = await store.openAdmin();
  const camera = await store.createProduct(admin, { stock: 3 });
  const buyers = [];
  for (let number = 1; number <= 8; number += 1) buyers.push(await store.openBuyer(`buyer-${number}@zenmart.test`));
  const conflictsBefore = fake.state.conflicts;
  fake.holdReads(buyers.length);

  const responses = await Promise.all(buyers.map((cookie, index) => store.request('/api/orders', {
    method: 'POST', cookie, headers: { 'Idempotency-Key': `race-${index}` }, json: orderPayload([camera]),
  })));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 201, 201, 409, 409, 409, 409, 409]);
  await Promise.all(responses.map((response) => response.json()));

  assert.ok(fake.state.conflicts - conflictsBefore >= buyers.length - 1, 'every writer but one must have collided and retried');
  assert.equal(await stockOf(store, camera.id), 0);
  const { data } = fake.document('zenmart_fake');
  assert.equal(data.orders.length, 3);
  assert.equal(data.products.find(({ id }) => id === camera.id).stock, 0);
});

test('when MongoDB cannot be reached the shop says so without leaking connection details, then recovers', async (context) => {
  const { store, fake } = await openMongoShop(context);
  context.mock.method(console, 'error', () => {});
  assert.equal((await store.request('/api/health')).status, 200);
  await closeStore();
  fake.state.reachable = false;

  const health = await store.request('/api/health');
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { status: 'unavailable' });
  const products = await store.request('/api/products');
  assert.equal(products.status, 503);
  assert.doesNotMatch(JSON.stringify(await products.json()), /fake\.test|ECONNREFUSED/);

  fake.state.reachable = true;
  assert.equal((await store.request('/api/health')).status, 200);
});

test('backups and restores work on the MongoDB store and move data between MongoDB and the local file', async (context) => {
  const { store, fake } = await openMongoShop(context);
  const { buyer, photoCamera, order } = await populateShop(store);
  const backups = join(store.directory, 'backups');
  const { directory, manifest } = await createBackup({ root: backups });
  assert.equal(manifest.storage, 'mongo');
  assert.deepEqual(manifest.counts, { products: 2, members: 2, orders: 1, inquiries: 1, images: 1 });
  const original = fake.document('zenmart_fake');

  // Into another, empty MongoDB database.
  await useDatabase('zenmart_restored');
  const restored = await restoreBackup(directory, { backupRoot: backups });
  assert.equal(restored.copied, 0);
  assert.equal(restored.unchanged, 1);
  const copy = fake.document('zenmart_restored');
  assert.deepEqual(copy.data, { ...original.data, sessions: [] });
  assert.deepEqual(fake.document('zenmart_fake'), original);
  const buyerAgain = await store.signInBuyer();
  assert.equal((await (await store.request(`/api/orders/${order.id}`, { cookie: buyerAgain })).json()).order.id, order.id);
  assert.equal((await store.request(photoCamera.image)).status, 200);
  assert.equal((await store.request('/api/session', { cookie: buyer })).status, 200);
  assert.equal((await (await store.request('/api/session', { cookie: buyer })).json()).member, null);

  // From MongoDB into the local file, and from that file into a third MongoDB database.
  await closeStore();
  delete process.env.MONGODB_URI;
  process.env.ZENMART_DATA_FILE = join(store.directory, 'moved.json');
  await restoreBackup(directory, { backupRoot: backups });
  assert.equal((await readDatabase()).orders.length, 1);
  const fromFile = await createBackup({ root: backups });
  assert.equal(fromFile.manifest.storage, 'file');
  assert.deepEqual(fromFile.manifest.counts, manifest.counts);

  process.env.MONGODB_URI = 'mongodb://fake.test/zenmart';
  process.env.ZENMART_DATA_FILE = join(store.directory, 'fresh.json');
  await useDatabase('zenmart_third');
  await restoreBackup(fromFile.directory, { backupRoot: backups });
  assert.deepEqual(fake.document('zenmart_third').data, copy.data);
});

test('checking a backup never connects to MongoDB, even when the environment points at it', async (context) => {
  const { store, fake } = await openMongoShop(context);
  await populateShop(store);
  const { directory } = await createBackup({ root: join(store.directory, 'backups') });
  await closeStore();
  const before = { ...fake.state, connectOptions: fake.state.connectOptions.length };

  await verifyBackup(directory);
  await rehearseRestore(directory);

  assert.deepEqual({ ...fake.state, connectOptions: fake.state.connectOptions.length }, before);
  assert.equal(process.env.MONGODB_URI, 'mongodb://fake.test/zenmart');
});

test('a new MongoDB store takes over the local data file, except in production where it starts empty', async (context) => {
  const { store, fake } = await openMongoShop(context, { environment: { ZENMART_SEED_DEMO: undefined } });
  const localProduct = {
    id: 'local-test-product', name: 'Local Test Product', category: 'cameras', priceWon: 50_000, stock: 1, status: 'ACTIVE',
  };
  await writeFile(process.env.ZENMART_DATA_FILE, JSON.stringify({
    products: [localProduct], members: [], sessions: [], orders: [], inquiries: [],
  }));

  const imported = await store.request('/api/products');
  assert.deepEqual((await imported.json()).products.map(({ id }) => id), ['local-test-product']);
  assert.deepEqual(fake.document('zenmart_fake').data.products.map(({ id }) => id), ['local-test-product']);

  await useDatabase('zenmart_production');
  process.env.NODE_ENV = 'production';
  const production = await store.request('/api/products');
  assert.deepEqual((await production.json()).products, []);
  assert.deepEqual(fake.document('zenmart_production').data.products, []);
});

test('MONGODB_COLLECTION keeps the store in a different collection, and unsafe names are refused', async (context) => {
  const { store, fake } = await openMongoShop(context, { environment: { MONGODB_COLLECTION: 'zenmart_other' } });
  context.after(() => { delete process.env.MONGODB_COLLECTION; });

  assert.equal((await store.request('/api/health')).status, 200);
  assert.deepEqual(fake.collections('zenmart_fake'), ['zenmart_other']);
  assert.equal(fake.document('zenmart_fake', 'zenmart_other').revision, 0);
  assert.equal(fake.document('zenmart_fake', 'store'), undefined);

  // A name that is not plain letters, digits, dash and underscore never reaches the database.
  await closeStore();
  process.env.MONGODB_COLLECTION = 'orders$.system';
  const refused = await store.request('/api/health');
  assert.equal(refused.status, 503);
  assert.deepEqual(fake.collections('zenmart_fake'), ['zenmart_other']);
});

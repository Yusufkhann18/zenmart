import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  BackupError, createBackup, isUnused, rehearseRestore, restoreBackup, verifyBackup,
} from '../lib/backup.mjs';
import { createHash } from 'node:crypto';
import { readDatabase } from '../lib/persistence.mjs';
import { startTestStore } from './helpers/http-store.mjs';
import { webp } from './helpers/images.mjs';
import { placeOrder, readOrder } from './helpers/orders.mjs';
import { populateShop } from './helpers/shop.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/backup.mjs', import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function openShop(context, environment = {}) {
  const store = await startTestStore(context, { environment: { ZENMART_SEED_DEMO: '0', ...environment } });
  const shop = await populateShop(store);
  return { store, ...shop, backups: join(store.directory, 'backups') };
}

// Points the running shop at a different, empty data file and upload folder.
async function moveToNewStore(context, parent) {
  const directory = join(parent, 'replacement');
  await mkdir(directory, { recursive: true });
  process.env.ZENMART_DATA_FILE = join(directory, 'store.json');
  process.env.ZENMART_PRODUCT_UPLOAD_DIR = join(directory, 'uploads');
  return directory;
}

async function copyOf(context, directory, name) {
  const copy = join(directory, '..', name);
  await rm(copy, { recursive: true, force: true });
  await cp(directory, copy, { recursive: true });
  context.after(() => rm(copy, { recursive: true, force: true }));
  return copy;
}

test('a backup holds the store, every image and a checksummed manifest, but no sign-in sessions', async (context) => {
  const { store, admin, photoCamera, backups } = await openShop(context);
  const { directory, manifest } = await createBackup({ root: backups });

  assert.equal(manifest.format, 'zenmart-backup/1');
  assert.equal(manifest.storage, 'file');
  assert.equal(manifest.sessionsIncluded, false);
  assert.deepEqual(manifest.counts, { products: 2, members: 2, orders: 1, inquiries: 1, images: 1 });
  assert.deepEqual(manifest.missingImages, []);
  const saved = JSON.parse(await readFile(join(directory, 'store.json'), 'utf8'));
  assert.deepEqual(saved.sessions, []);
  assert.deepEqual(saved.products.map(({ id }) => id).sort(), [photoCamera.id, ...saved.products.map(({ id }) => id)].filter((id, index, ids) => ids.indexOf(id) === index).sort());

  const imageName = photoCamera.image.split('/').pop();
  assert.deepEqual(await readFile(join(directory, 'uploads', imageName)), webp);
  assert.equal(manifest.files[`uploads/${imageName}`].sha256, sha256(webp));
  assert.equal(manifest.files['store.json'].sha256, sha256(await readFile(join(directory, 'store.json'))));
  await verifyBackup(directory);

  // The shop is untouched: people who were signed in stay signed in.
  const session = await store.request('/api/session', { cookie: admin });
  assert.equal((await session.json()).member.role, 'ADMIN');
  if (process.platform !== 'win32') {
    assert.equal((await stat(join(directory, 'store.json'))).mode & 0o077, 0, 'customer data must not be readable by others');
    assert.equal((await stat(directory)).mode & 0o077, 0);
  }
});

test('backups made in the same second get their own folders', async (context) => {
  const { backups } = await openShop(context);
  const now = new Date('2026-12-12T10:30:00Z');
  const first = await createBackup({ root: backups, now });
  const second = await createBackup({ root: backups, now });

  assert.match(first.directory, /zenmart-20261212-103000$/);
  assert.match(second.directory, /zenmart-20261212-103000-2$/);
  assert.deepEqual((await readdir(backups)).sort(), ['zenmart-20261212-103000', 'zenmart-20261212-103000-2']);
});

test('a backup reports images that products use but the upload folder lacks, and still succeeds', async (context) => {
  const { photoCamera, backups } = await openShop(context);
  const imageName = photoCamera.image.split('/').pop();
  await rm(join(process.env.ZENMART_PRODUCT_UPLOAD_DIR, imageName));

  const { directory, manifest } = await createBackup({ root: backups });
  assert.deepEqual(manifest.missingImages, [imageName]);
  assert.equal(manifest.counts.images, 0);
  await verifyBackup(directory);
});

test('restoring into a new empty store brings back products, accounts, orders, messages and images', async (context) => {
  const { store, admin, buyer, photoCamera, plainCamera, order, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  await moveToNewStore(context, store.directory);
  assert.deepEqual((await (await store.request('/api/products')).json()).products, []);

  const result = await restoreBackup(directory, { backupRoot: backups });
  assert.equal(result.copied, 1);
  assert.equal(result.safetyBackup, null);

  const products = (await (await store.request('/api/products')).json()).products;
  assert.deepEqual(products.map(({ id }) => id).sort(), [photoCamera.id, plainCamera.id].sort());
  const image = await store.request(photoCamera.image);
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), webp);

  // Sessions are not part of a backup: everyone signs in again, with the same passwords.
  for (const cookie of [admin, buyer]) {
    assert.equal((await (await store.request('/api/session', { cookie })).json()).member, null);
  }
  const buyerAgain = await store.signInBuyer();
  const restoredOrder = await readOrder(store, buyerAgain, order.id);
  assert.equal(restoredOrder.status, 'PAUSE');
  assert.equal(restoredOrder.total, order.total);
  assert.deepEqual(restoredOrder.items.map(({ id }) => id).sort(), [photoCamera.id, plainCamera.id].sort());
  const adminAgain = await store.openAdmin();
  const inbox = await store.request('/admin/contact', { cookie: adminAgain });
  assert.match(await inbox.text(), /Is it in stock\?/);
});

test('a store that has only ever held the demo catalog counts as unused', async (context) => {
  const { store, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  await moveToNewStore(context, store.directory);
  process.env.ZENMART_SEED_DEMO = '1';
  assert.equal((await readDatabase()).products.length, 40);

  assert.equal(isUnused(await readDatabase()), true);
  const result = await restoreBackup(directory, { backupRoot: backups });
  assert.equal(result.safetyBackup, null);
  assert.equal((await readDatabase()).products.length, 2);

  assert.equal(isUnused(await readDatabase()), false);
  const demo = { products: [{ id: 'iphone-11' }], members: [], orders: [], inquiries: [] };
  assert.equal(isUnused(demo), true);
  for (const used of [
    { ...demo, members: [{}] }, { ...demo, orders: [{}] }, { ...demo, inquiries: [{}] },
    { ...demo, products: [{ id: 'iphone-11' }, { id: 'my-own-product' }] },
  ]) {
    assert.equal(isUnused(used), false);
  }
});

test('restoring over a store that holds data needs --force, and saves what it replaces first', async (context) => {
  const { store, buyer, photoCamera, order, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  const second = await placeOrder(store, buyer, [photoCamera]);

  await assert.rejects(restoreBackup(directory, { backupRoot: backups }), (error) => {
    assert.ok(error instanceof BackupError);
    assert.match(error.message, /already holds data \(2 products, 2 accounts, 2 orders, 1 messages\).*--force/);
    return true;
  });
  assert.equal((await readDatabase()).orders.length, 2);

  const result = await restoreBackup(directory, { force: true, backupRoot: backups });
  assert.match(result.safetyBackup.directory, /before-restore-/);
  assert.equal(result.unchanged, 1);
  assert.equal(result.copied, 0);
  const after = await readDatabase();
  assert.deepEqual(after.orders.map(({ id }) => id), [order.id]);
  assert.equal(after.sessions.length, 0);

  const saved = await verifyBackup(result.safetyBackup.directory);
  assert.deepEqual(saved.database.orders.map(({ id }) => id).sort(), [order.id, second.id].sort());
});

test('restoring never overwrites a different image that already has the same name', async (context) => {
  const { store, photoCamera, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  await moveToNewStore(context, store.directory);
  const imageName = photoCamera.image.split('/').pop();
  await mkdir(process.env.ZENMART_PRODUCT_UPLOAD_DIR, { recursive: true });
  await writeFile(join(process.env.ZENMART_PRODUCT_UPLOAD_DIR, imageName), 'someone else');

  await assert.rejects(restoreBackup(directory, { backupRoot: backups }), /different image named/);
  assert.equal(await readFile(join(process.env.ZENMART_PRODUCT_UPLOAD_DIR, imageName), 'utf8'), 'someone else');
  assert.deepEqual((await readDatabase()).products, []);
});

test('verification rejects backups that were changed, damaged, incomplete or never were backups', async (context) => {
  const { photoCamera, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  const imageName = photoCamera.image.split('/').pop();
  const manifestOf = async (folder) => JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
  const rewrite = async (folder, mutate) => {
    const manifest = await manifestOf(folder);
    mutate(manifest);
    await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest));
  };
  const rejected = async (name, prepare, pattern) => {
    const copy = await copyOf(context, directory, name);
    await prepare(copy);
    await assert.rejects(verifyBackup(copy), (error) => error instanceof BackupError && pattern.test(error.message), name);
  };

  await rejected('flipped-image', async (copy) => {
    const path = join(copy, 'uploads', imageName);
    const bytes = await readFile(path);
    bytes[bytes.length - 1] ^= 0xff;
    await writeFile(path, bytes);
  }, /changed or damaged: uploads\//);
  await rejected('edited-store', async (copy) => {
    const path = join(copy, 'store.json');
    await writeFile(path, (await readFile(path, 'utf8')).replace('Photo Camera', 'Free Camera'));
  }, /changed or damaged: store\.json/);
  await rejected('deleted-image', (copy) => rm(join(copy, 'uploads', imageName)), /missing: uploads\//);
  await rejected('extra-image', (copy) => writeFile(join(copy, 'uploads', '11111111-1111-1111-1111-111111111111.png'), 'x'),
    /does not list: uploads\/11111111/);
  await rejected('extra-file', (copy) => writeFile(join(copy, 'notes.txt'), 'x'), /does not list: notes\.txt/);
  await rejected('other-format', (copy) => rewrite(copy, (manifest) => { manifest.format = 'something-else'; }), /not a Zenmart backup/);
  await rejected('no-manifest', (copy) => rm(join(copy, 'manifest.json')), /Missing manifest\.json/);
  await rejected('broken-manifest', (copy) => writeFile(join(copy, 'manifest.json'), '{ nope'), /manifest\.json is not valid JSON/);
  await rejected('path-escape', (copy) => rewrite(copy, (manifest) => {
    manifest.files['../../outside.txt'] = { bytes: 1, sha256: sha256('x') };
  }), /unexpected file: \.\.\/\.\.\/outside\.txt/);
  await rejected('no-store-entry', (copy) => rewrite(copy, (manifest) => { delete manifest.files['store.json']; }),
    /does not list store\.json/);
  await rejected('wrong-counts', (copy) => rewrite(copy, (manifest) => { manifest.counts.orders = 99; }), /counts/);
  await rejected('not-a-store', async (copy) => {
    const bytes = Buffer.from('{"products":"many"}');
    await writeFile(join(copy, 'store.json'), bytes);
    await rewrite(copy, (manifest) => { manifest.files['store.json'] = { bytes: bytes.length, sha256: sha256(bytes) }; });
  }, /does not look like a Zenmart store/);
  await assert.rejects(verifyBackup(join(directory, 'does-not-exist')), /Missing manifest\.json/);
});

test('a rehearsal proves a backup restores, without touching the live shop or its settings', async (context) => {
  const { store, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  const liveStore = await readFile(process.env.ZENMART_DATA_FILE);
  const liveImages = await readdir(process.env.ZENMART_PRODUCT_UPLOAD_DIR);
  const names = ['MONGODB_URI', 'ZENMART_DATA_FILE', 'ZENMART_PRODUCT_UPLOAD_DIR'];
  const settings = () => names.map((name) => process.env[name]);
  // A set MONGODB_URI must be ignored during the rehearsal and put back afterwards.
  process.env.MONGODB_URI = 'mongodb://rehearsal-must-not-connect.invalid';
  const before = settings();

  const manifest = await rehearseRestore(directory);
  assert.deepEqual(manifest.counts, { products: 2, members: 2, orders: 1, inquiries: 1, images: 1 });
  assert.deepEqual(settings(), before);
  delete process.env.MONGODB_URI;
  assert.deepEqual(await readFile(process.env.ZENMART_DATA_FILE), liveStore);
  assert.deepEqual(await readdir(process.env.ZENMART_PRODUCT_UPLOAD_DIR), liveImages);
  assert.equal((await store.request('/api/products')).status, 200);

  const damaged = await copyOf(context, directory, 'damaged');
  await writeFile(join(damaged, 'store.json'), '{}');
  process.env.MONGODB_URI = 'mongodb://rehearsal-must-not-connect.invalid';
  await assert.rejects(rehearseRestore(damaged), BackupError);
  assert.deepEqual(settings(), before);

  // With nothing configured (a fresh machine) the rehearsal must leave nothing configured behind.
  const dataFile = process.env.ZENMART_DATA_FILE;
  const uploads = process.env.ZENMART_PRODUCT_UPLOAD_DIR;
  for (const name of names) delete process.env[name];
  await rehearseRestore(directory);
  assert.deepEqual(settings(), [undefined, undefined, undefined]);
  Object.assign(process.env, { ZENMART_DATA_FILE: dataFile, ZENMART_PRODUCT_UPLOAD_DIR: uploads });
});

test('a backup file that does contain sign-in sessions never brings them back', async (context) => {
  const { store, admin, backups } = await openShop(context);
  const { directory } = await createBackup({ root: backups });
  const foreign = await copyOf(context, directory, 'with-sessions');
  const path = join(foreign, 'store.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  saved.sessions = [{ token: 'a'.repeat(64), memberId: saved.members[0].id, expiresAt: Date.now() + 60_000 }];
  const bytes = Buffer.from(JSON.stringify(saved));
  await writeFile(path, bytes);
  const manifest = JSON.parse(await readFile(join(foreign, 'manifest.json'), 'utf8'));
  manifest.files['store.json'] = { bytes: bytes.length, sha256: sha256(bytes) };
  await writeFile(join(foreign, 'manifest.json'), JSON.stringify(manifest));
  await moveToNewStore(context, store.directory);

  await restoreBackup(foreign, { backupRoot: backups });
  assert.deepEqual((await readDatabase()).sessions, []);
  assert.equal((await (await store.request('/api/session', { cookie: admin })).json()).member, null);
});

test('the backup command saves, verifies and restores from the command line', async (context) => {
  const { store, backups } = await openShop(context);
  const environment = {
    ...process.env,
    NODE_ENV: 'test',
    // An empty value stops the command reading MONGODB_URI from a developer's .env file.
    MONGODB_URI: '',
    ZENMART_DATA_FILE: process.env.ZENMART_DATA_FILE,
    ZENMART_PRODUCT_UPLOAD_DIR: process.env.ZENMART_PRODUCT_UPLOAD_DIR,
    ZENMART_SEED_DEMO: '0',
  };
  const command = (...args) => run(process.execPath, [cli, ...args], { cwd: store.directory, env: environment });

  const created = await command('create', '--out', backups);
  assert.match(created.stdout, /Backup saved to .*zenmart-\d{8}-\d{6}/);
  assert.match(created.stdout, /2 products, 2 accounts, 1 orders, 1 messages, 1 images/);
  const [folder] = await readdir(backups);
  const directory = join(backups, folder);

  const verified = await command('verify', directory);
  assert.match(verified.stdout, /a test restore matched it exactly/);

  const refused = await command('restore', directory).catch((error) => error);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Error: The store already holds data .*--force/);

  const replacement = join(store.directory, 'cli-target');
  const target = { ...environment, ZENMART_DATA_FILE: join(replacement, 'store.json'),
    ZENMART_PRODUCT_UPLOAD_DIR: join(replacement, 'uploads') };
  const restored = await run(process.execPath, [cli, 'restore', directory], { cwd: store.directory, env: target });
  assert.match(restored.stdout, /Restored 2 products, 2 accounts, 1 orders, 1 messages, 1 images\./);
  assert.match(restored.stdout, /Everyone has to sign in again/);
  assert.equal(JSON.parse(await readFile(join(replacement, 'store.json'), 'utf8')).orders.length, 1);

  const usage = await command('restore').catch((error) => error);
  assert.equal(usage.code, 1);
  assert.match(usage.stderr, /Usage: npm run restore/);
  const unknown = await command('explode').catch((error) => error);
  assert.equal(unknown.code, 1);
  await writeFile(join(directory, 'store.json'), '{}');
  const damaged = await command('verify', directory).catch((error) => error);
  assert.equal(damaged.code, 1);
  assert.match(damaged.stderr, /Error: A backup file was changed or damaged: store\.json/);
});

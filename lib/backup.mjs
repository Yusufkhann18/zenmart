import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { initialProducts } from './data.mjs';
import { readDatabase, updateDatabase } from './persistence.mjs';
import { uploadDirectory } from './product-images.mjs';

export const BACKUP_FORMAT = 'zenmart-backup/1';
// A MongoDB document holds at most 16 MiB, and the whole store is one document.
export const LARGE_STORE_BYTES = 8 * 1024 * 1024;

const IMAGE_NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:png|jpg|webp)$/;
const IMAGE_URL = /^\/api\/product-images\/([^/?#]+)$/;
const demoProductIds = new Set(initialProducts.map(({ id }) => id));

export class BackupError extends Error {}

function checksum(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function describe(bytes) {
  return { bytes: bytes.length, sha256: checksum(bytes) };
}

function countsOf(database, images) {
  return {
    products: database.products.length,
    members: database.members.length,
    orders: database.orders.length,
    inquiries: database.inquiries?.length ?? 0,
    images,
  };
}

async function entriesOf(directory) {
  try {
    return await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function referencedImages(database) {
  const names = new Set();
  for (const product of database.products) {
    for (const url of [product.image, ...(Array.isArray(product.images) ? product.images : [])]) {
      const name = typeof url === 'string' ? IMAGE_URL.exec(url)?.[1] : undefined;
      if (name && IMAGE_NAME.test(name)) names.add(name);
    }
  }
  return names;
}

// A store nobody has used yet: no accounts, orders or messages, and at most the demo catalog.
export function isUnused(database) {
  return database.members.length === 0 && database.orders.length === 0
    && (database.inquiries?.length ?? 0) === 0
    && database.products.every(({ id }) => demoProductIds.has(id));
}

export function describeContents(database) {
  const { products, members, orders, inquiries } = countsOf(database, 0);
  return `${products} products, ${members} accounts, ${orders} orders, ${inquiries} messages`;
}

// Writes a folder holding the whole store (without sign-in sessions), every uploaded image and a manifest
// with sizes and SHA-256 checksums. The folder holds customer data, so keep it private.
export async function createBackup({ root = 'backups', label = 'zenmart', now = new Date() } = {}) {
  const database = { ...(await readDatabase()), sessions: [] };
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  await mkdir(resolve(root), { recursive: true, mode: 0o700 });
  let directory;
  for (let attempt = 1; ; attempt += 1) {
    directory = resolve(root, `${label}-${stamp}${attempt > 1 ? `-${attempt}` : ''}`);
    try {
      await mkdir(directory, { mode: 0o700 });
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt >= 100) throw error;
    }
  }

  const store = Buffer.from(JSON.stringify(database, null, 2));
  await writeFile(join(directory, 'store.json'), store, { mode: 0o600 });
  const files = { 'store.json': describe(store) };

  const source = uploadDirectory();
  const present = (await entriesOf(source)).filter((name) => IMAGE_NAME.test(name)).sort();
  await mkdir(join(directory, 'uploads'), { mode: 0o700 });
  for (const name of present) {
    const bytes = await readFile(join(source, name));
    await writeFile(join(directory, 'uploads', name), bytes, { mode: 0o600 });
    files[`uploads/${name}`] = describe(bytes);
  }

  const manifest = {
    format: BACKUP_FORMAT,
    createdAt: now.toISOString(),
    storage: process.env.MONGODB_URI?.trim() ? 'mongo' : 'file',
    sessionsIncluded: false,
    counts: countsOf(database, present.length),
    missingImages: [...referencedImages(database)].filter((name) => !present.includes(name)).sort(),
    storeBytes: store.length,
    files,
  };
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  return { directory, manifest };
}

async function readJson(path, label) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new BackupError(`Missing ${label}. Is this a folder made by "npm run backup"?`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new BackupError(`${label} is not valid JSON.`);
  }
}

// Proves a backup folder is complete and untouched, and returns what it holds.
export async function verifyBackup(directory) {
  const root = resolve(directory);
  const manifest = await readJson(join(root, 'manifest.json'), 'manifest.json');
  if (manifest?.format !== BACKUP_FORMAT) {
    throw new BackupError(`This is not a Zenmart backup (expected format ${BACKUP_FORMAT}).`);
  }
  const { files } = manifest;
  if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.hasOwn(files, 'store.json')) {
    throw new BackupError('The manifest does not list store.json.');
  }

  const contents = new Map();
  for (const [name, expected] of Object.entries(files)) {
    const allowed = name === 'store.json' || (name.startsWith('uploads/') && IMAGE_NAME.test(name.slice(8)));
    if (!allowed) throw new BackupError(`The manifest lists an unexpected file: ${name}`);
    let bytes;
    try {
      bytes = await readFile(join(root, ...name.split('/')));
    } catch {
      throw new BackupError(`A file from the backup is missing: ${name}`);
    }
    if (bytes.length !== expected?.bytes || checksum(bytes) !== expected?.sha256) {
      throw new BackupError(`A backup file was changed or damaged: ${name}`);
    }
    contents.set(name, bytes);
  }
  const unlisted = [
    ...(await entriesOf(root)).filter((name) => !['manifest.json', 'store.json', 'uploads'].includes(name)),
    ...(await entriesOf(join(root, 'uploads'))).map((name) => `uploads/${name}`).filter((name) => !contents.has(name)),
  ];
  if (unlisted.length) throw new BackupError(`The backup folder holds files the manifest does not list: ${unlisted.join(', ')}`);

  let database;
  try {
    database = JSON.parse(contents.get('store.json').toString('utf8'));
  } catch {
    throw new BackupError('store.json is not valid JSON.');
  }
  const collections = ['products', 'members', 'orders'];
  if (!collections.every((key) => Array.isArray(database?.[key])) || (database.inquiries != null && !Array.isArray(database.inquiries))
      || (database.sessions != null && !Array.isArray(database.sessions))) {
    throw new BackupError('store.json does not look like a Zenmart store.');
  }
  const images = [...contents.keys()].filter((name) => name.startsWith('uploads/')).length;
  if (!isDeepStrictEqual(manifest.counts, countsOf(database, images))) {
    throw new BackupError('The counts in the manifest do not match store.json and the images.');
  }
  return { directory: root, manifest, database, contents };
}

// Replaces the configured store (MONGODB_URI, or ZENMART_DATA_FILE) and upload folder with a backup.
// A store that already holds data is only replaced with force, after a safety backup of it.
export async function restoreBackup(directory, { force = false, backupRoot = 'backups', now = new Date() } = {}) {
  const backup = await verifyBackup(directory);
  const current = await readDatabase();
  let safetyBackup = null;
  if (!isUnused(current)) {
    if (!force) {
      throw new BackupError(`The store already holds data (${describeContents(current)}). `
        + 'Restoring replaces it. Run again with --force to save a safety backup first and then replace it.');
    }
    safetyBackup = await createBackup({ root: backupRoot, label: 'before-restore', now });
  }

  // Images go first: if anything stops half way, the store never points at an image that is missing.
  const target = uploadDirectory();
  await mkdir(target, { recursive: true });
  let copied = 0;
  let unchanged = 0;
  for (const [name, bytes] of backup.contents) {
    if (!name.startsWith('uploads/')) continue;
    const destination = join(target, name.slice(8));
    const existing = await readFile(destination).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (existing) {
      if (!existing.equals(bytes)) throw new BackupError(`A different image named ${name.slice(8)} is already in the upload folder.`);
      unchanged += 1;
    } else {
      await writeFile(destination, bytes, { mode: 0o600, flag: 'wx' });
      copied += 1;
    }
  }
  await updateDatabase((store) => {
    for (const key of Object.keys(store)) delete store[key];
    Object.assign(store, structuredClone(backup.database), { sessions: [] });
  });
  return { manifest: backup.manifest, copied, unchanged, safetyBackup };
}

// Restores a backup into a throwaway local store and compares the result with the backup, so a backup is
// known to work before it is needed. Never touches the configured store or upload folder.
export async function rehearseRestore(directory) {
  const backup = await verifyBackup(directory);
  const scratch = await mkdtemp(join(tmpdir(), 'zenmart-rehearsal-'));
  const keys = ['MONGODB_URI', 'ZENMART_DATA_FILE', 'ZENMART_PRODUCT_UPLOAD_DIR'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    delete process.env.MONGODB_URI;
    process.env.ZENMART_DATA_FILE = join(scratch, 'store.json');
    process.env.ZENMART_PRODUCT_UPLOAD_DIR = join(scratch, 'uploads');
    await restoreBackup(backup.directory);

    const restored = await readDatabase();
    if (!isDeepStrictEqual(restored, { ...backup.database, sessions: [] })) {
      throw new BackupError('The restored store differs from the backup.');
    }
    for (const [name, expected] of Object.entries(backup.manifest.files)) {
      if (!name.startsWith('uploads/')) continue;
      const bytes = await readFile(join(scratch, 'uploads', name.slice(8)));
      if (checksum(bytes) !== expected.sha256) throw new BackupError(`The restored image differs from the backup: ${name}`);
    }
    return backup.manifest;
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(scratch, { recursive: true, force: true });
  }
}

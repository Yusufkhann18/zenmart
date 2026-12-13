import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { usdCentsToWon } from '../shared/currency.js';
import { initialProducts } from './data.mjs';

const STATE_ID = 'state';
const MAX_BSON_BYTES = 16 * 1024 * 1024;
const MAX_UPDATE_ATTEMPTS = 16;
let pendingFileWrite = Promise.resolve();
let mongoStore;
let loadMongoDriver = () => import('mongodb');

// Tests swap in an in-memory stand-in for the MongoDB driver; the server always uses the real package.
export function useMongoDriver(loader = () => import('mongodb')) {
  loadMongoDriver = loader;
}

// The same driver the store uses, for tools (the restore drill) that need to talk to MongoDB themselves.
export function mongoDriver() {
  return loadMongoDriver();
}

export class StoreError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// The store is one document in one collection of one database. MONGODB_COLLECTION exists so a restore drill can work
// in a throwaway collection next to the real one; leave it unset in normal use.
export function mongoDatabaseName() {
  const name = process.env.MONGODB_DB?.trim() || 'zenmart';
  if (Buffer.byteLength(name) >= 64 || /[\\/. "$*<>:|?\0]/.test(name)) {
    throw new StoreError(503, 'Enter a valid MongoDB database name in MONGODB_DB.');
  }
  return name;
}

export function mongoCollectionName() {
  const name = process.env.MONGODB_COLLECTION?.trim() || 'store';
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(name)) {
    throw new StoreError(503, 'Enter a valid MongoDB collection name in MONGODB_COLLECTION.');
  }
  return name;
}

function databasePath() {
  return resolve(process.env.ZENMART_DATA_FILE || '.data/store.json');
}

// A new store starts with the demo catalog, except in production, so demo products are never sold by accident.
// ZENMART_SEED_DEMO=1 or =0 overrides that choice.
function demoCatalogEnabled() {
  const choice = process.env.ZENMART_SEED_DEMO?.trim();
  if (choice === '1') return true;
  if (choice === '0') return false;
  return process.env.NODE_ENV !== 'production';
}

function seedDatabase() {
  return {
    products: !demoCatalogEnabled() ? [] : initialProducts.map(({ price, originalPrice, ...product }) => ({
      ...product,
      priceWon: usdCentsToWon(Math.round(price * 100)),
      originalPriceWon: originalPrice == null ? null : usdCentsToWon(Math.round(originalPrice * 100)),
      status: 'ACTIVE',
    })),
    members: [],
    sessions: [],
    orders: [],
    inquiries: [],
  };
}

function hasLegacyPrices(product) {
  return Object.hasOwn(product, 'priceCents') || Object.hasOwn(product, 'originalPriceCents');
}

function upgradeCatalog(database) {
  for (const product of database.products) {
    if (!hasLegacyPrices(product)) continue;
    if (!Object.hasOwn(product, 'priceWon')) {
      product.priceWon = usdCentsToWon(product.priceCents);
    }
    if (!Object.hasOwn(product, 'originalPriceWon')) {
      product.originalPriceWon = product.originalPriceCents == null
        ? null
        : usdCentsToWon(product.originalPriceCents);
    }
    delete product.priceCents;
    delete product.originalPriceCents;
  }
  return database;
}

async function readFileDatabase(path = databasePath()) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return seedDatabase();
  }
}

function updateFileDatabase(update) {
  const path = databasePath();
  const task = pendingFileWrite.then(async () => {
    const database = upgradeCatalog(await readFileDatabase(path));
    const result = await update(database);
    const tempPath = `${path}.${randomUUID()}.tmp`;
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(tempPath, JSON.stringify(database, null, 2), { mode: 0o600, flag: 'wx' });
      await rename(tempPath, path);
    } catch (error) {
      await unlink(tempPath).catch(() => {});
      throw error;
    }
    return result;
  });
  pendingFileWrite = task.catch(() => {});
  return task;
}

// The cause stays on the error for tools such as the restore drill; the server only ever sends the message.
function mongoUnavailable(cause) {
  const error = new StoreError(503, 'MongoDB is unavailable. Check the database server and connection settings.');
  if (cause) error.cause = cause;
  return error;
}

function validateMongoState(state) {
  if (!Number.isSafeInteger(state?.revision) || state.revision < 0 ||
      !['products', 'members', 'sessions', 'orders'].every((key) => Array.isArray(state.data?.[key])) ||
      (state.data.inquiries != null && !Array.isArray(state.data.inquiries))) {
    throw new StoreError(503, 'MongoDB contains an invalid Zenmart store.');
  }
  return state;
}

function checkMongoSize(bson, state) {
  if (bson.calculateObjectSize(state, { ignoreUndefined: true }) > MAX_BSON_BYTES) {
    throw new StoreError(507, 'The Zenmart store exceeds MongoDB’s document size limit.');
  }
}

async function connectMongo(uri) {
  const name = mongoDatabaseName();
  const collectionLabel = mongoCollectionName();

  let client;
  try {
    const { BSON, MongoClient } = await loadMongoDriver();
    client = new MongoClient(uri, {
      ignoreUndefined: true,
      readPreference: 'primary',
      serverSelectionTimeoutMS: 5000,
      writeConcern: { w: 'majority' },
    });
    await client.connect();
    const collection = client.db(name).collection(collectionLabel);
    let state = await collection.findOne({ _id: STATE_ID });
    if (!state) {
      // Outside production a new MongoDB store takes over the local data file, so a store can move to MongoDB.
      // In production it always starts empty, so test data can never arrive by accident: move data on purpose
      // with "npm run backup" and "npm run restore".
      const starting = process.env.NODE_ENV === 'production' ? seedDatabase() : await readFileDatabase();
      const initial = validateMongoState({ _id: STATE_ID, revision: 0, data: upgradeCatalog(starting) });
      checkMongoSize(BSON, initial);
      try {
        await collection.updateOne({ _id: STATE_ID }, { $setOnInsert: { revision: 0, data: initial.data } }, { upsert: true });
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      state = await collection.findOne({ _id: STATE_ID });
    }
    validateMongoState(state);
    return { bson: BSON, client, collection };
  } catch (error) {
    await client?.close().catch(() => {});
    if (error instanceof StoreError) throw error;
    // Driver errors may contain connection-string details.
    throw mongoUnavailable(error);
  }
}

function mongoConnection(uri) {
  mongoStore ??= connectMongo(uri).catch((error) => {
    mongoStore = undefined;
    throw error;
  });
  return mongoStore;
}

async function readMongoState(collection) {
  let state;
  try {
    state = await collection.findOne({ _id: STATE_ID });
  } catch (error) {
    throw mongoUnavailable(error);
  }
  return validateMongoState(state);
}

async function updateMongoDatabase(uri, update) {
  const { bson, collection } = await mongoConnection(uri);
  for (let attempt = 0; attempt < MAX_UPDATE_ATTEMPTS; attempt++) {
    const state = await readMongoState(collection);
    const result = await update(upgradeCatalog(state.data));
    checkMongoSize(bson, state);
    // The revision keeps inventory, orders, and points in the same atomic update.
    let write;
    try {
      write = await collection.updateOne(
        { _id: STATE_ID, revision: state.revision },
        { $set: { data: state.data }, $inc: { revision: 1 } },
      );
    } catch (error) {
      throw mongoUnavailable(error);
    }
    if (write.matchedCount === 1) return result;
    await setTimeout(Math.min(5 * 2 ** attempt, 100) + Math.floor(Math.random() * 10));
  }
  throw new StoreError(503, 'The store is busy. Try again.');
}

export async function initializeStore() {
  const uri = process.env.MONGODB_URI?.trim();
  const connection = uri ? await mongoConnection(uri) : null;
  const database = connection ? (await readMongoState(connection.collection)).data : await readFileDatabase();
  if (database.products.some(hasLegacyPrices)) {
    // The normal write path uses the latest snapshot and persists the catalog upgrade.
    await updateDatabase(() => {});
  }
  return uri ? 'mongo' : 'file';
}

// A cheap read for the health endpoint: proves the data file or MongoDB can be reached and understood.
export async function checkStore() {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    await readFileDatabase();
    return 'file';
  }
  const { collection } = await mongoConnection(uri);
  let state;
  try {
    state = await collection.findOne({ _id: STATE_ID }, { projection: { revision: 1 } });
  } catch (error) {
    throw mongoUnavailable(error);
  }
  if (!Number.isSafeInteger(state?.revision)) throw new StoreError(503, 'MongoDB contains an invalid Zenmart store.');
  return 'mongo';
}

// How many writes the stored state has seen (MongoDB only; null for the local file). Used by the restore drill.
export async function storeRevision() {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return null;
  const { collection } = await mongoConnection(uri);
  return (await readMongoState(collection)).revision;
}

export async function closeStore() {
  const connection = await mongoStore?.catch(() => null);
  mongoStore = undefined;
  await connection?.client.close();
}

export async function readDatabase() {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return upgradeCatalog(await readFileDatabase());
  const { collection } = await mongoConnection(uri);
  return upgradeCatalog((await readMongoState(collection)).data);
}

export function updateDatabase(update) {
  const uri = process.env.MONGODB_URI?.trim();
  return uri ? updateMongoDatabase(uri, update) : updateFileDatabase(update);
}

// A small in-memory stand-in for the parts of the MongoDB driver that Zenmart uses: collections, findOne with a
// projection, updateOne with a revision filter, $set, $inc, $setOnInsert and upsert, and drop. It lets the tests exercise
// the store's own MongoDB logic (seeding, revision checks and retries, restore) without a database server.
// A few milliseconds, like a real round trip, so concurrent requests overlap between their read and their write.
const networkDelay = () => new Promise((resolve) => setTimeout(resolve, 3));

// `onWrite({ database, collection, document })` runs after every stored change and may alter the stored document,
// to prove that a check notices damaged data.
export function createFakeMongo({ onWrite } = {}) {
  const databases = new Map();
  const state = { connections: 0, closed: 0, updates: 0, conflicts: 0, reachable: true, connectOptions: [] };
  let barrier = null;

  const collectionOf = (database, name) => {
    if (!databases.has(database)) databases.set(database, new Map());
    const collections = databases.get(database);
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };

  class Collection {
    constructor(database, name) {
      this.database = database;
      this.name = name;
    }

    get documents() {
      return collectionOf(this.database, this.name);
    }

    async findOne(filter, options = {}) {
      if (barrier) {
        const current = barrier;
        await new Promise((resolve) => {
          current.waiting.push(resolve);
          if (current.waiting.length >= current.count) {
            barrier = null;
            for (const release of current.waiting) release();
          }
        });
      }
      await networkDelay();
      const found = this.documents.get(filter._id);
      if (!found) return null;
      const copy = structuredClone(found);
      if (!options.projection) return copy;
      return Object.fromEntries(Object.entries(copy).filter(([key]) => key === '_id' || options.projection[key]));
    }

    async updateOne(filter, update, options = {}) {
      await networkDelay();
      const found = this.documents.get(filter._id);
      if (!found) {
        if (!options.upsert) return { matchedCount: 0 };
        this.documents.set(filter._id, { _id: filter._id, ...structuredClone(update.$setOnInsert ?? {}) });
        onWrite?.({ database: this.database, collection: this.name, document: this.documents.get(filter._id) });
        return { matchedCount: 0, upsertedCount: 1 };
      }
      if (filter.revision !== undefined && found.revision !== filter.revision) {
        state.conflicts += 1;
        return { matchedCount: 0 };
      }
      Object.assign(found, structuredClone(update.$set ?? {}));
      for (const [key, amount] of Object.entries(update.$inc ?? {})) found[key] += amount;
      state.updates += 1;
      onWrite?.({ database: this.database, collection: this.name, document: found });
      return { matchedCount: 1 };
    }

    async drop() {
      await networkDelay();
      const collections = databases.get(this.database);
      if (!collections?.has(this.name)) {
        throw Object.assign(new Error('ns not found'), { code: 26, codeName: 'NamespaceNotFound' });
      }
      collections.delete(this.name);
      return true;
    }
  }

  class MongoClient {
    constructor(uri, options) {
      this.uri = uri;
      state.connectOptions.push(options);
    }

    async connect() {
      if (!state.reachable) throw new Error(`connect ECONNREFUSED ${this.uri}`);
      state.connections += 1;
    }

    db(name) {
      return { collection: (collection) => new Collection(name, collection) };
    }

    async close() {
      state.closed += 1;
    }
  }

  const BSON = { calculateObjectSize: (value) => Buffer.byteLength(JSON.stringify(value)) };
  return {
    driver: { MongoClient, BSON },
    state,
    // Makes the next `count` reads wait for each other, so that many writers are certain to start from the same revision.
    holdReads: (count) => {
      barrier = { count, waiting: [] };
    },
    // The stored state document of a collection, for assertions.
    document: (database = 'zenmart', collection = 'store') => {
      const found = databases.get(database)?.get(collection)?.get('state');
      return found && structuredClone(found);
    },
    // The names of the collections that exist in a database.
    collections: (database = 'zenmart') => [...(databases.get(database)?.keys() ?? [])].sort(),
  };
}

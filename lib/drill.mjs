import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { BackupError, createBackup, describeContents, restoreBackup, verifyBackup } from './backup.mjs';
import { projectRoot } from './env.mjs';
import {
  closeStore, mongoCollectionName, mongoDatabaseName, mongoDriver, readDatabase, storeRevision, updateDatabase,
} from './persistence.mjs';

// The restore drill: proves that the backup of the REAL store can be restored, and that the real server then
// serves the restored data and images, before that is ever needed. It only reads the real store. Everything it
// writes goes to throwaway collections (MongoDB) or a temporary folder, which it removes at the end.

export const SCRATCH_PREFIX = 'zenmart_drill_';
const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const CONCURRENT_WRITES = 10;
const START_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;

function setEnvironment(changes) {
  const previous = Object.fromEntries(Object.keys(changes).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

// Runs `action` against a different store, then goes back. The store keeps one cached connection, so it is closed
// before and after every switch.
async function withStore(changes, action) {
  await closeStore();
  const restore = setEnvironment(changes);
  try {
    return await action();
  } finally {
    await closeStore().catch(() => {});
    restore();
  }
}

// A child server must not read a developer's .env over the values below: an empty value counts as "set".
function childEnvironment(changes) {
  return {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: '0',
    ZENMART_ALERT_TELEGRAM_TOKEN: '',
    ZENMART_ALERT_WEBHOOK_URL: '',
    ...Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value ?? ''])),
  };
}

function connectionSecrets(uri) {
  if (!uri) return [];
  const secrets = [uri];
  try {
    const { password } = new URL(uri);
    if (password) secrets.push(password, decodeURIComponent(password));
  } catch {
    // A connection string that does not parse is still hidden whole.
  }
  return secrets;
}

// The report is shared with whoever helps with the drill, so it never holds a connection string or password.
function scrubber(secrets) {
  const known = secrets.filter((secret) => secret && secret.length >= 4);
  return (text) => {
    let clean = String(text).replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]*/gi, 'mongodb://<hidden>');
    for (const secret of known) clean = clean.split(secret).join('<hidden>');
    return clean;
  };
}

function failureText(error, scrub) {
  const parts = [error instanceof Error ? error.message : String(error)];
  const { cause } = error ?? {};
  if (cause) {
    const label = [cause.name, cause.codeName ?? cause.code].filter(Boolean).join(' ');
    parts.push(`(${[label, cause.message].filter(Boolean).join(': ')})`);
  }
  return scrub(parts.join(' ')).replace(/\s+/g, ' ').slice(0, 800);
}

function without(object, key) {
  const { [key]: ignored, ...rest } = object;
  return rest;
}

function differingKeys(actual, expected) {
  return [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter((key) => !isDeepStrictEqual(actual[key], expected[key]));
}

// The server logs one JSON line per problem in production and plain text otherwise; show the messages, not stack traces.
function startupProblems(stderr) {
  const messages = stderr.split('\n').filter(Boolean).map((line) => {
    try {
      const entry = JSON.parse(line);
      return entry?.level === 'error' ? entry.message : null;
    } catch {
      return line;
    }
  }).filter(Boolean);
  return messages.slice(-4).join(' | ');
}

async function startServer(environment, scrub) {
  const child = spawn(process.execPath, [SERVER], {
    cwd: projectRoot, env: environment, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  const exited = once(child, 'exit');
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
  };

  let address;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!address) {
    address = /Zenmart is running at (http:\/\/\S+)/.exec(output.stdout)?.[1];
    if (address) break;
    if (child.exitCode !== null || child.signalCode !== null) {
      const problems = scrub(startupProblems(output.stderr)).slice(0, 600);
      throw new Error(`The server stopped while starting (exit code ${child.exitCode ?? child.signalCode}). ${problems}`);
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`The server did not start within ${START_TIMEOUT_MS / 1000} seconds.`);
    }
    await sleep(25);
  }
  return { address, output, stop };
}

async function get(address, path) {
  return fetch(new URL(path, address), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function getJson(address, path) {
  const response = await get(address, path);
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function eachLimited(items, limit, action) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await action(queue.shift());
  }));
}

async function dropScratchCollections(names, scrub) {
  const uri = process.env.MONGODB_URI?.trim();
  const { MongoClient } = await mongoDriver();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const database = client.db(mongoDatabaseName());
    for (const name of names) {
      // Only collections made by the drill are ever dropped.
      if (!name.startsWith(SCRATCH_PREFIX)) throw new Error(`Refusing to drop ${name}.`);
      try {
        await database.collection(name).drop();
      } catch (error) {
        if (error?.codeName !== 'NamespaceNotFound' && error?.code !== 26) throw error;
      }
    }
  } catch (error) {
    throw new Error(`Could not remove the scratch collections ${names.join(', ')} from MongoDB `
      + `(remove them by hand): ${failureText(error, scrub)}`);
  } finally {
    await client.close().catch(() => {});
  }
}

// Returns { ok, source, steps, warnings, backup, text }. `httpChecks: false` skips the steps that start a real
// server (used by tests that replace the MongoDB driver, which a separate process cannot share).
export async function runDrill({ root = 'backups', report = () => {}, httpChecks = true, now = new Date() } = {}) {
  const uri = process.env.MONGODB_URI?.trim() || '';
  const source = uri ? 'mongo' : 'file';
  const password = randomBytes(18).toString('base64url');
  const scrub = scrubber([...connectionSecrets(uri), password]);
  const lines = [];
  const steps = [];
  const warnings = [];
  const note = (line) => { lines.push(line); report(line); };

  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '');
  const collections = {
    restored: `${SCRATCH_PREFIX}${stamp}_${randomBytes(3).toString('hex')}`,
    production: `${SCRATCH_PREFIX}${stamp}_${randomBytes(3).toString('hex')}_prod`,
  };
  let scratch;
  let backup = null;
  let expected = null;
  let written = [];
  // Scratch collections can only exist once a step has started using them.
  let touched = false;

  async function check(name, action) {
    try {
      const detail = scrub((await action()) ?? '');
      steps.push({ name, ok: true, detail });
      note(`PASS  ${name}${detail ? ` - ${detail}` : ''}`);
      return true;
    } catch (error) {
      const detail = failureText(error, scrub);
      steps.push({ name, ok: false, detail });
      note(`FAIL  ${name} - ${detail}`);
      return false;
    }
  }

  // Steps that build on each other: after a failure the rest are skipped, because they would only fail for the same reason.
  async function chain(list) {
    for (let index = 0; index < list.length; index += 1) {
      if (!(await check(...list[index]))) {
        for (const [name] of list.slice(index + 1)) {
          steps.push({ name, ok: null, detail: 'skipped' });
          note(`SKIP  ${name} - an earlier step failed`);
        }
        return;
      }
    }
  }

  const restoredStore = {
    MONGODB_COLLECTION: source === 'mongo' ? collections.restored : undefined,
    MONGODB_URI: source === 'mongo' ? uri : undefined,
    NODE_ENV: 'development',
    ZENMART_DATA_FILE: undefined,
    ZENMART_PRODUCT_UPLOAD_DIR: undefined,
    ZENMART_SEED_DEMO: '0',
  };

  note(`Zenmart restore drill, ${now.toISOString()}`);
  note(`Real store: ${source === 'mongo' ? 'MongoDB' : 'local data file'}`);
  note('');

  try {
    scratch = await mkdtemp(join(tmpdir(), 'zenmart-drill-'));
    restoredStore.ZENMART_DATA_FILE = join(scratch, source === 'mongo' ? 'unused.json' : 'restored-store.json');
    restoredStore.ZENMART_PRODUCT_UPLOAD_DIR = join(scratch, 'restored-uploads');
    const safetyRoot = join(scratch, 'safety-backups');

    if (source === 'mongo' && [mongoCollectionName()].some((name) => name.startsWith(SCRATCH_PREFIX))) {
      throw new Error(`The real store's collection name must not start with ${SCRATCH_PREFIX}.`);
    }

    await chain([
      ['Read the real store', async () => {
        const live = await readDatabase();
        const where = source === 'mongo' ? `MongoDB database "${mongoDatabaseName()}"` : 'local data file';
        return `${where}: ${describeContents(live)}`;
      }],
      ['Make a backup of it', async () => {
        const made = await createBackup({ root, label: 'zenmart', now });
        backup = made;
        const { counts, missingImages, storeBytes } = made.manifest;
        if (missingImages.length) {
          warnings.push(`${missingImages.length} image(s) used by products are missing from the upload folder `
            + `(${missingImages.slice(0, 3).join(', ')}${missingImages.length > 3 ? ', ...' : ''}). The backup cannot hold what is not there.`);
        }
        return `kept as ${basename(made.directory)}: ${counts.images} images, store ${kib(storeBytes)}`;
      }],
      ['Verify the backup against its checksums', async () => {
        const verified = await verifyBackup(backup.directory);
        expected = { ...verified.database, sessions: [] };
        backup = { ...backup, contents: verified.contents };
        return `${Object.keys(verified.manifest.files).length} files match their SHA-256`;
      }],
      ['Restore the backup into a separate scratch store', () => withStore(restoredStore, async () => {
        touched = true;
        const result = await restoreBackup(backup.directory, { backupRoot: safetyRoot });
        const target = source === 'mongo' ? `MongoDB collection ${collections.restored}` : 'a temporary data file';
        return `into ${target}: ${result.copied} images copied`;
      })],
      ['Compare the restored data and images with the backup', () => withStore(restoredStore, async () => {
        const restored = await readDatabase();
        const different = differingKeys(restored, expected);
        if (different.length) throw new BackupError(`The restored store differs from the backup in: ${different.join(', ')}.`);

        const folder = restoredStore.ZENMART_PRODUCT_UPLOAD_DIR;
        const wanted = Object.keys(backup.manifest.files).filter((name) => name.startsWith('uploads/')).map((name) => name.slice(8)).sort();
        const found = (await readdir(folder).catch(() => [])).sort();
        if (!isDeepStrictEqual(found, wanted)) throw new BackupError('The restored upload folder does not hold exactly the images of the backup.');
        for (const name of wanted) {
          if (sha256(await readFile(join(folder, name))) !== backup.manifest.files[`uploads/${name}`].sha256) {
            throw new BackupError(`The restored image differs from the backup: ${name}`);
          }
        }
        const parts = Object.keys(expected).filter((key) => key !== 'sessions');
        return `${parts.join(', ')} and ${wanted.length} images are identical`;
      })],
      ...(httpChecks ? [['Start the real server on the restored store and read it over HTTP', async () => {
        const server = await startServer(childEnvironment(restoredStore), scrub);
        try {
          const health = await getJson(server.address, '/api/health');
          if (health.status !== 200 || health.body?.status !== 'ok' || health.body.storage !== source) {
            throw new Error(`/api/health answered ${health.status} ${JSON.stringify(health.body)}.`);
          }
          const active = expected.products.filter(({ status }) => status === 'ACTIVE').map(({ id }) => id).sort();
          const listed = await getJson(server.address, '/api/products');
          const served = (listed.body?.products ?? []).map(({ id }) => id).sort();
          if (listed.status !== 200 || !isDeepStrictEqual(served, active)) {
            throw new Error(`/api/products listed ${served.length} products, the backup has ${active.length} active ones.`);
          }
          if (active.length) {
            const one = await getJson(server.address, `/api/products/${encodeURIComponent(active[0])}`);
            if (one.status !== 200) throw new Error(`A single product answered ${one.status}.`);
          }
          const images = Object.entries(backup.manifest.files).filter(([name]) => name.startsWith('uploads/'));
          await eachLimited(images, 8, async ([name, details]) => {
            const file = name.slice(8);
            const response = await get(server.address, `/api/product-images/${file}`);
            const bytes = Buffer.from(await response.arrayBuffer());
            if (response.status !== 200 || response.headers.get('content-type') !== IMAGE_TYPES[file.split('.').pop()]
                || sha256(bytes) !== details.sha256) {
              throw new Error(`The image ${file} was not served as it was backed up (status ${response.status}).`);
            }
          });
          return `${active.length} active products and ${images.length} images served correctly`;
        } finally {
          await server.stop();
        }
      }]] : []),
      [`Write ${CONCURRENT_WRITES} changes at the same time and lose none`, () => withStore(restoredStore, async () => {
        const before = await readDatabase();
        const revisionBefore = await storeRevision();
        written = Array.from({ length: CONCURRENT_WRITES }, (_, index) => `drill-${index + 1}`);
        await Promise.all(written.map((id) => updateDatabase((database) => {
          (database.inquiries ??= []).push({
            id, name: 'Drill', email: 'drill@example.invalid', subject: 'Drill', message: 'Concurrent write check',
            createdAt: new Date().toISOString(),
          });
        })));
        const after = await readDatabase();
        const present = (after.inquiries ?? []).filter(({ id }) => written.includes(id)).map(({ id }) => id).sort();
        if (!isDeepStrictEqual(present, [...written].sort())) {
          throw new Error(`${present.length} of ${written.length} concurrent changes were stored (each must be stored exactly once).`);
        }
        const changed = differingKeys(without(after, 'inquiries'), without(before, 'inquiries'));
        if (changed.length || (after.inquiries.length !== (before.inquiries?.length ?? 0) + written.length)) {
          throw new Error(`Concurrent changes altered other data${changed.length ? `: ${changed.join(', ')}` : ''}.`);
        }
        if (source === 'mongo') {
          const used = (await storeRevision()) - revisionBefore;
          if (used !== written.length) throw new Error(`The store revision moved by ${used}, expected ${written.length}.`);
          return `${written.length} of ${written.length} stored once each, revision +${used}`;
        }
        return `${written.length} of ${written.length} stored once each`;
      })],
      ['Restore over a store that already holds data (--force) and keep a safety backup', () => withStore(restoredStore, async () => {
        let refused = false;
        try {
          await restoreBackup(backup.directory, { backupRoot: safetyRoot });
        } catch (error) {
          if (!(error instanceof BackupError)) throw error;
          refused = true;
        }
        if (!refused) throw new Error('A store that holds data was replaced without --force.');

        const forced = await restoreBackup(backup.directory, { force: true, backupRoot: safetyRoot, now });
        const safety = await verifyBackup(forced.safetyBackup.directory);
        const kept = (safety.database.inquiries ?? []).filter(({ id }) => written.includes(id)).length;
        if (kept !== written.length) throw new Error('The safety backup does not hold the data that was replaced.');
        const different = differingKeys(await readDatabase(), expected);
        if (different.length) throw new BackupError(`After the forced restore the store differs from the backup in: ${different.join(', ')}.`);
        return 'refused without --force; with --force the safety backup kept the old data and the backup came back whole';
      })],
    ]);

    if (httpChecks) {
      await check('A production server on a new database starts empty and ignores test data', async () => {
        // A local data file full of test data sits where a developer's .env would point; production must not read it.
        const testData = join(scratch, 'test-data.json');
        if (source === 'mongo') {
          await writeFile(testData, JSON.stringify({
            products: [{ id: 'drill-test-product', name: 'Drill test product', category: 'test', status: 'ACTIVE', priceWon: 1000, stock: 1 }],
            members: [], sessions: [], orders: [], inquiries: [],
          }));
        }
        const production = {
          MONGODB_COLLECTION: source === 'mongo' ? collections.production : undefined,
          MONGODB_URI: source === 'mongo' ? uri : undefined,
          NODE_ENV: 'production',
          ZENMART_ADMIN_EMAIL: 'drill-admin@example.invalid',
          ZENMART_ADMIN_PASSWORD: password,
          ZENMART_DATA_FILE: source === 'mongo' ? testData : join(scratch, 'production-store.json'),
          ZENMART_PRODUCT_UPLOAD_DIR: join(scratch, 'production-uploads'),
          ZENMART_RATE_LIMIT: '',
          ZENMART_SECURE_COOKIES: '1',
          ZENMART_SEED_DEMO: '',
          ZENMART_TRUST_PROXY: '1',
        };
        touched = true;
        const server = await startServer(childEnvironment(production), scrub);
        try {
          const health = await getJson(server.address, '/api/health');
          if (health.status !== 200 || health.body?.status !== 'ok' || health.body.storage !== source) {
            throw new Error(`/api/health answered ${health.status} ${JSON.stringify(health.body)}.`);
          }
          const listed = await getJson(server.address, '/api/products');
          if (listed.status !== 200 || !isDeepStrictEqual(listed.body?.products, [])) {
            throw new Error(`A new production store listed ${listed.body?.products?.length ?? '?'} products; it must start empty.`);
          }
          const failed = server.output.stderr.split('\n').filter((line) => line.startsWith('{') && line.includes('"level":"error"'));
          if (failed.length) throw new Error(`The production server logged ${failed.length} error(s) while starting.`);
          return source === 'mongo'
            ? 'empty catalog, no demo products, the local test data file was not imported'
            : 'empty catalog, no demo products';
        } finally {
          await server.stop();
        }
      });
    }
  } catch (error) {
    note(`FAIL  Preparing the drill - ${failureText(error, scrub)}`);
    steps.push({ name: 'Preparing the drill', ok: false, detail: failureText(error, scrub) });
  } finally {
    await closeStore().catch(() => {});
    await check('Remove the scratch data', async () => {
      if (source === 'mongo' && touched) await dropScratchCollections(Object.values(collections), scrub);
      if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      return source === 'mongo' && touched ? 'scratch collections dropped, temporary files removed' : 'temporary files removed';
    });
    await closeStore().catch(() => {});
  }

  const failed = steps.filter(({ ok }) => ok === false).length;
  const passed = steps.filter(({ ok }) => ok === true).length;
  const ok = failed === 0 && passed > 0;
  note('');
  for (const warning of warnings) note(`WARNING  ${scrub(warning)}`);
  note(`RESULT: ${ok ? 'PASSED' : 'FAILED'} (${passed} passed, ${failed} failed${steps.length - passed - failed ? `, ${steps.length - passed - failed} skipped` : ''})`);
  return { ok, source, steps, warnings, backup: backup ? { directory: backup.directory, manifest: backup.manifest } : null, text: `${lines.join('\n')}\n` };
}

export async function writeDrillReport(root, now, text) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const path = join(root, `drill-${stamp}.txt`);
  await writeFile(path, text, { mode: 0o600 });
  return path;
}

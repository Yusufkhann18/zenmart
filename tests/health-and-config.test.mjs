import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { productionProblems } from '../lib/config.mjs';
import { startTestStore } from './helpers/http-store.mjs';

test('the health endpoint answers 200 while the store can be read, without being rate limited', async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_RATE_LIMIT: 'on' } });

  const response = await store.request('/api/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ok', storage: 'file' });

  assert.equal((await store.request('/api/health', { method: 'HEAD' })).status, 200);
  for (let check = 1; check <= 100; check += 1) {
    const repeated = await store.request('/api/health');
    assert.equal(repeated.status, 200);
    await repeated.json();
  }
  const wrongMethod = await store.request('/api/health', { method: 'POST', json: {} });
  assert.equal(wrongMethod.status, 404);
  await wrongMethod.json();
  const extraPath = await store.request('/api/health/details');
  assert.equal(extraPath.status, 404);
  await extraPath.json();
});

test('the health endpoint answers 503 without details when the store cannot be read', async (context) => {
  const store = await startTestStore(context);
  const errors = context.mock.method(console, 'error', () => {});
  await writeFile(process.env.ZENMART_DATA_FILE, '{ this is not json');

  const response = await store.request('/api/health');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'unavailable' });
  assert.equal(errors.mock.callCount(), 1);
});

test('production logs one JSON line per error that a platform can alert on', async (context) => {
  const store = await startTestStore(context, { environment: { NODE_ENV: 'production' } });
  const errors = context.mock.method(console, 'error', () => {});
  await writeFile(process.env.ZENMART_DATA_FILE, '{ this is not json');

  const response = await store.request('/api/products');
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: 'The store could not complete your request.' });
  assert.equal(errors.mock.callCount(), 1);
  const entry = JSON.parse(errors.mock.calls[0].arguments[0]);
  assert.equal(entry.level, 'error');
  assert.equal(entry.event, 'api-request-failed');
  assert.equal(entry.method, 'GET');
  assert.equal(entry.path, '/api/products');
  assert.ok(entry.time && entry.message && entry.stack);
});

const readyForSale = {
  NODE_ENV: 'production',
  HOST: '0.0.0.0',
  ZENMART_SECURE_COOKIES: '1',
  ZENMART_TRUST_PROXY: '1',
  ZENMART_ADMIN_EMAIL: 'owner@example.com',
  ZENMART_ADMIN_PASSWORD: 'a-long-unique-password',
  ZENMART_PRODUCT_UPLOAD_DIR: '/data/uploads',
};
const check = (env, details = {}) => productionProblems({
  env: { ...readyForSale, ...env }, storage: 'mongo', hasAdministrator: false, ...details,
});

test('settings are not checked outside production', () => {
  assert.deepEqual(productionProblems({ env: { NODE_ENV: 'development' }, storage: 'file', hasAdministrator: false }),
    { errors: [], warnings: [] });
  assert.deepEqual(productionProblems({ env: {}, storage: 'file', hasAdministrator: false }), { errors: [], warnings: [] });
});

test('a correctly configured production shop starts with nothing to report', () => {
  assert.deepEqual(check({}), { errors: [], warnings: [] });
  assert.deepEqual(check({ ZENMART_TRUST_PROXY: '0' }), { errors: [], warnings: [] });
});

test('production refuses to start with insecure cookies, an unknown proxy setup or no strong administrator', () => {
  const messages = (env, details) => check(env, details).errors.join('\n');

  assert.match(messages({ ZENMART_SECURE_COOKIES: undefined }), /ZENMART_SECURE_COOKIES=1/);
  assert.match(messages({ ZENMART_SECURE_COOKIES: 'true' }), /ZENMART_SECURE_COOKIES=1/);
  for (const value of [undefined, '', 'yes', '-1', '1.5', '11']) {
    assert.match(messages({ ZENMART_TRUST_PROXY: value }), /ZENMART_TRUST_PROXY/, JSON.stringify(value));
  }
  assert.match(messages({ ZENMART_ADMIN_EMAIL: undefined }), /ZENMART_ADMIN_EMAIL/);
  assert.match(messages({ ZENMART_ADMIN_EMAIL: 'not an email' }), /ZENMART_ADMIN_EMAIL/);
  assert.match(messages({ ZENMART_ADMIN_PASSWORD: undefined }), /ZENMART_ADMIN_PASSWORD/);
  assert.match(messages({ ZENMART_ADMIN_PASSWORD: 'short-pass' }), /at least 12 characters/);
  assert.equal(check({ ZENMART_ADMIN_PASSWORD: 'exactly12chr' }).errors.length, 0);
});

test('once the administrator exists the sign-in variables are optional, and a leftover password is flagged', () => {
  const existing = { hasAdministrator: true };
  assert.deepEqual(check({ ZENMART_ADMIN_EMAIL: undefined, ZENMART_ADMIN_PASSWORD: undefined }, existing),
    { errors: [], warnings: [] });
  const { errors, warnings } = check({}, existing);
  assert.deepEqual(errors, []);
  assert.match(warnings.join('\n'), /ZENMART_ADMIN_PASSWORD is no longer used/);
});

test('production warns about storage, uploads, limits, demo data and the listening address', () => {
  const warnings = check({
    ZENMART_PRODUCT_UPLOAD_DIR: undefined, ZENMART_RATE_LIMIT: 'off', ZENMART_SEED_DEMO: '1', HOST: undefined,
  }, { storage: 'file' }).warnings.join('\n');

  assert.match(warnings, /local data file/);
  assert.match(warnings, /ZENMART_PRODUCT_UPLOAD_DIR/);
  assert.match(warnings, /ZENMART_RATE_LIMIT=off/);
  assert.match(warnings, /ZENMART_SEED_DEMO=1/);
  assert.match(warnings, /HOST=0\.0\.0\.0/);
  assert.match(check({ HOST: 'localhost' }).warnings.join('\n'), /HOST=0\.0\.0\.0/);
  assert.match(check({ HOST: '127.0.0.1' }).warnings.join('\n'), /HOST=0\.0\.0\.0/);
});

test('production warns, without refusing to start, while demo products are on sale', () => {
  assert.deepEqual(check({}, { demoProducts: 0 }), { errors: [], warnings: [] });
  const one = check({}, { demoProducts: 1 });
  assert.deepEqual(one.errors, []);
  assert.match(one.warnings.join('\n'), /^1 demo product is on sale in this store\. Remove or pause them in the administration area/);
  assert.match(check({}, { demoProducts: 40 }).warnings.join('\n'), /^40 demo products are on sale/);
});

async function catalogSize(context, environment) {
  const store = await startTestStore(context, { environment });
  const response = await store.request('/api/products');
  assert.equal(response.status, 200);
  return (await response.json()).products.length;
}

test('a new store has the demo catalog, except in production where it starts empty', async (context) => {
  assert.equal(await catalogSize(context, {}), 40);
  assert.equal(await catalogSize(context, { NODE_ENV: 'production' }), 0);
});

test('ZENMART_SEED_DEMO overrides the catalog choice in both directions', async (context) => {
  assert.equal(await catalogSize(context, { NODE_ENV: 'production', ZENMART_SEED_DEMO: '1' }), 40);
  assert.equal(await catalogSize(context, { ZENMART_SEED_DEMO: '0' }), 0);
});

test('an empty production catalog still lets the administrator add the first real product', async (context) => {
  const store = await startTestStore(context, { environment: { NODE_ENV: 'production' } });
  const admin = await store.openAdmin();
  const product = await store.createProduct(admin, { name: 'First Real Product', stock: 5 });

  const response = await store.request('/api/products');
  assert.deepEqual((await response.json()).products.map(({ id }) => id), [product.id]);
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../server.mjs', import.meta.url));

async function startServer(context, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zenmart-server-'));
  const environment = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: '0',
    NODE_ENV: 'production',
    // An empty value stops the server reading MONGODB_URI from a developer's .env file.
    MONGODB_URI: '',
    ZENMART_DATA_FILE: join(directory, 'store.json'),
    ZENMART_PRODUCT_UPLOAD_DIR: join(directory, 'uploads'),
    ZENMART_SECURE_COOKIES: '1',
    ZENMART_TRUST_PROXY: '1',
    ZENMART_ADMIN_EMAIL: 'owner@example.com',
    ZENMART_ADMIN_PASSWORD: 'a-long-unique-password',
    ZENMART_RATE_LIMIT: '',
    ZENMART_SEED_DEMO: '',
    ...overrides,
  };
  const child = spawn(process.execPath, [server], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  const output = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  const exited = once(child, 'exit');
  context.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  });

  const outcome = await Promise.race([
    exited.then(([code]) => ({ code })),
    new Promise((resolve) => {
      const poll = setInterval(() => {
        const address = /Zenmart is running at (http:\/\/\S+)/.exec(output.stdout)?.[1];
        if (address) {
          clearInterval(poll);
          resolve({ address });
        }
      }, 20);
      context.after(() => clearInterval(poll));
    }),
  ]);
  return { ...outcome, output };
}

test('a correctly configured production server starts empty and answers the health check', { timeout: 30_000 }, async (context) => {
  const { address, output } = await startServer(context);
  assert.ok(address, `the server did not start: ${output.stderr}`);

  const health = await fetch(new URL('/api/health', address));
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok', storage: 'file' });
  const products = await fetch(new URL('/api/products', address));
  assert.deepEqual((await products.json()).products, []);
  // Warnings are one JSON line each, so a platform can alert on them.
  const warning = output.stderr.split('\n').filter(Boolean).map((line) => JSON.parse(line)).find(({ event }) => event === 'configuration');
  assert.equal(warning.level, 'warn');
  assert.match(warning.message, /local data file/);
});

test('a production server with unsafe settings refuses to start and says why', { timeout: 30_000 }, async (context) => {
  const { code, output } = await startServer(context, { ZENMART_SECURE_COOKIES: '', ZENMART_TRUST_PROXY: '' });
  assert.equal(code, 1);
  assert.doesNotMatch(output.stdout, /Zenmart is running/);
  const errors = output.stderr.split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter(({ level, event }) => level === 'error' && event === 'configuration');
  assert.deepEqual(errors.map(({ message }) => message.split(' ').slice(0, 2).join(' ')), ['Set ZENMART_SECURE_COOKIES=1', 'Set ZENMART_TRUST_PROXY']);
});

test('outside production the server starts with the demo catalog and no checks', { timeout: 30_000 }, async (context) => {
  const { address, output } = await startServer(context, {
    NODE_ENV: '', ZENMART_SECURE_COOKIES: '', ZENMART_TRUST_PROXY: '', ZENMART_ADMIN_EMAIL: '', ZENMART_ADMIN_PASSWORD: '',
  });
  assert.ok(address, `the server did not start: ${output.stderr}`);
  const products = await fetch(new URL('/api/products', address));
  assert.equal((await products.json()).products.length, 40);
});

test('a production server that still sells demo products starts, and logs a warning about them', { timeout: 30_000 }, async (context) => {
  const { address, output } = await startServer(context, { ZENMART_SEED_DEMO: '1' });
  assert.ok(address, `the server did not start: ${output.stderr}`);
  const products = await fetch(new URL('/api/products', address));
  assert.equal((await products.json()).products.length, 40);
  const warnings = output.stderr.split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter(({ event }) => event === 'configuration').map(({ message }) => message);
  assert.ok(warnings.some((message) => /^40 demo products are on sale/.test(message)), warnings.join(' | '));
});

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setAdministratorPassword } from '../lib/store.mjs';
import { startTestStore } from './helpers/http-store.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/admin.mjs', import.meta.url));
const newPassword = 'a brand new long password';

async function signIn(store, password) {
  const response = await store.request('/api/login', { method: 'POST', json: { email: store.admin.email, password } });
  return { status: response.status, body: await response.json() };
}

test('a new administrator password replaces the old one and signs that account out everywhere', async (context) => {
  const store = await startTestStore(context);
  const oldSession = await store.openAdmin();
  const buyer = await store.openBuyer();

  const changed = await setAdministratorPassword(store.admin.email.toUpperCase(), newPassword);
  assert.equal(changed.email, store.admin.email);

  assert.equal((await signIn(store, store.admin.password)).status, 401);
  const stale = await store.request('/api/session', { cookie: oldSession });
  assert.equal((await stale.json()).member, null);
  const untouched = await store.request('/api/session', { cookie: buyer });
  assert.equal((await untouched.json()).member.email, 'buyer@zenmart.test');
  const accepted = await signIn(store, newPassword);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.member.role, 'ADMIN');
});

test('the password change refuses weak passwords and accounts that are not administrators', async (context) => {
  const store = await startTestStore(context);
  await store.openAdmin();
  await store.openBuyer();

  await assert.rejects(setAdministratorPassword(store.admin.email, 'too short'), { status: 400 });
  await assert.rejects(setAdministratorPassword(store.admin.email, 'x'.repeat(257)), { status: 400 });
  await assert.rejects(setAdministratorPassword('buyer@zenmart.test', newPassword), { status: 404 });
  await assert.rejects(setAdministratorPassword('nobody@zenmart.test', newPassword), { status: 404 });
  await assert.rejects(setAdministratorPassword('not an email', newPassword), { status: 400 });
  assert.equal((await signIn(store, store.admin.password)).status, 200);
});

test('the command takes a password from ZENMART_NEW_ADMIN_PASSWORD and never prints it', async (context) => {
  const store = await startTestStore(context);
  await store.openAdmin();

  const { stdout, stderr } = await run(process.execPath, [cli, '--email', store.admin.email], {
    env: { ...process.env, MONGODB_URI: '', ZENMART_NEW_ADMIN_PASSWORD: newPassword },
  });

  assert.match(stdout, /Changing the password of admin@zenmart\.test in the local data file\./);
  assert.match(stdout, /Done\./);
  assert.doesNotMatch(stdout + stderr, new RegExp(newPassword));
  assert.equal((await signIn(store, store.admin.password)).status, 401);
  assert.equal((await signIn(store, newPassword)).status, 200);
});

test('the command explains itself without an email, for an unknown administrator, and without a terminal or password', async (context) => {
  const store = await startTestStore(context);
  const environment = { ...process.env, MONGODB_URI: '', ZENMART_NEW_ADMIN_PASSWORD: '' };

  await assert.rejects(run(process.execPath, [cli], { env: environment }),
    (error) => error.code === 2 && /Usage: npm run admin:password/.test(error.stderr));
  await assert.rejects(
    run(process.execPath, [cli, '--email', 'nobody@zenmart.test'], { env: { ...environment, ZENMART_NEW_ADMIN_PASSWORD: newPassword } }),
    (error) => error.code === 1 && /no administrator with this email address/.test(error.stderr),
  );
  // execFile gives the command no terminal, so it cannot ask.
  await assert.rejects(run(process.execPath, [cli, '--email', store.admin.email], { env: environment }),
    (error) => error.code === 1 && /no terminal to type the password in/.test(error.stderr));
  assert.equal((await signIn(store, store.admin.password)).status, 200);
});

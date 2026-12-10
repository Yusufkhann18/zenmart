import assert from 'node:assert/strict';
import test from 'node:test';
import { startTestStore } from './helpers/http-store.mjs';
import { openAdminPage, placeOrder, submitAdminForm } from './helpers/orders.mjs';

const email = 'buyer@zenmart.test';

async function findUser(store, admin, address = email) {
  const response = await store.request('/api/admin/users', { cookie: admin });
  assert.equal(response.status, 200);
  const user = (await response.json()).users.find((entry) => entry.email === address);
  assert.ok(user, 'The buyer must be listed for administrators');
  return user;
}

async function setStatus(store, admin, id, status) {
  const response = await store.request(`/api/admin/users/${id}`, { method: 'PATCH', cookie: admin, json: { status } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.status, status);
}

async function assertSignedIn(store, cookies) {
  for (const cookie of cookies) {
    const session = await store.request('/api/session', { cookie });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).member?.email, email);
  }
}

async function assertSignedOut(store, cookies) {
  for (const cookie of cookies) {
    const session = await store.request('/api/session', { cookie });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).member, null);
    const orders = await store.request('/api/orders', { cookie });
    assert.equal(orders.status, 401);
    await orders.json();
  }
}

function signIn(store) {
  return store.request('/api/login', { method: 'POST', json: { email, password: store.buyerPassword } });
}

test('blocking a buyer ends every open session at once and refuses a new sign-in', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const first = await store.openBuyer();
  const second = await store.signInBuyer();
  const user = await findUser(store, admin);
  assert.equal(user.status, 'ACTIVE');
  await assertSignedIn(store, [first, second]);

  await setStatus(store, admin, user.id, 'BLOCK');
  await assertSignedOut(store, [first, second]);

  const refused = await signIn(store);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).message, 'This account is blocked.');
  await assertSignedOut(store, [first, second]);
});

test('restoring a blocked buyer needs a fresh sign-in and keeps their orders', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const first = await store.openBuyer();
  const second = await store.signInBuyer();
  const camera = await store.createProduct(admin);
  const order = await placeOrder(store, first, [camera]);
  const user = await findUser(store, admin);

  await setStatus(store, admin, user.id, 'BLOCK');
  await setStatus(store, admin, user.id, 'ACTIVE');
  await assertSignedOut(store, [first, second]);

  const fresh = await store.signInBuyer();
  await assertSignedIn(store, [fresh]);
  await assertSignedOut(store, [first, second]);
  const own = await store.request('/api/orders', { cookie: fresh });
  assert.deepEqual((await own.json()).orders.map(({ id }) => id), [order.id]);

  const listed = await store.request('/api/admin/orders', { cookie: admin });
  const [adminView] = (await listed.json()).orders;
  assert.equal(adminView.id, order.id);
  assert.equal(adminView.member.email, email);
});

test('deleting a buyer ends their sessions, keeps the email reserved, and restoring needs a fresh sign-in', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const first = await store.openBuyer();
  const second = await store.signInBuyer();
  const camera = await store.createProduct(admin);
  const order = await placeOrder(store, first, [camera]);
  const user = await findUser(store, admin);

  await setStatus(store, admin, user.id, 'DELETE');
  await assertSignedOut(store, [first, second]);
  const refused = await signIn(store);
  assert.equal(refused.status, 401);
  assert.equal((await refused.json()).message, 'Email or password is incorrect.');
  const signup = await store.request('/api/signup', {
    method: 'POST', json: { name: 'Second Try', email, password: 'Another fixture password' },
  });
  assert.equal(signup.status, 409);
  await signup.json();

  await setStatus(store, admin, user.id, 'ACTIVE');
  await assertSignedOut(store, [first, second]);
  const fresh = await store.signInBuyer();
  await assertSignedIn(store, [fresh]);
  const own = await store.request('/api/orders', { cookie: fresh });
  assert.deepEqual((await own.json()).orders.map(({ id }) => id), [order.id]);
});

test('only administrators change buyer status, only buyers can be changed, and only to a valid status', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const user = await findUser(store, admin);
  const adminId = (await (await store.request('/api/session', { cookie: admin })).json()).member.id;
  const change = (cookie, id, status) => store.request(`/api/admin/users/${id}`, {
    method: 'PATCH', cookie, json: { status },
  });

  for (const [cookie, expected] of [[buyer, 403], [undefined, 401]]) {
    const response = await change(cookie, user.id, 'BLOCK');
    assert.equal(response.status, expected);
    await response.json();
  }
  for (const [id, status, expected] of [[user.id, 'BANNED', 400], [user.id, undefined, 400],
    ['missing-user', 'BLOCK', 404], [adminId, 'BLOCK', 404]]) {
    const response = await change(admin, id, status);
    assert.equal(response.status, expected, `${id} ${status}`);
    await response.json();
  }

  assert.equal((await findUser(store, admin)).status, 'ACTIVE');
  await assertSignedIn(store, [buyer]);
  const adminSession = await store.request('/api/session', { cookie: admin });
  assert.equal((await adminSession.json()).member.role, 'ADMIN');
});

test('the native admin form blocks and restores a buyer with the same session rules', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const first = await store.openBuyer();
  const second = await store.signInBuyer();
  const user = await findUser(store, admin);
  const form = await openAdminPage(store, admin, '/admin/users');
  const statusPath = `/admin/users/${user.id}/status`;

  const invalid = await submitAdminForm(store, statusPath, form, { status: 'BANNED' });
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /Choose a valid user status/);
  await assertSignedIn(store, [first, second]);

  const blocked = await submitAdminForm(store, statusPath, form, { status: 'BLOCK' });
  assert.equal(blocked.status, 303);
  assert.equal(blocked.headers.get('Location'), '/admin/users?saved=1');
  await blocked.text();
  await assertSignedOut(store, [first, second]);
  assert.equal((await signIn(store)).status, 403);

  const restored = await submitAdminForm(store, statusPath, form, { status: 'ACTIVE' });
  assert.equal(restored.status, 303);
  await restored.text();
  await assertSignedOut(store, [first, second]);
  await assertSignedIn(store, [await store.signInBuyer()]);
});

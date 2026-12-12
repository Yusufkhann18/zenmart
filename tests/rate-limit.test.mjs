import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RATE_LIMITS, RateLimitError, clientAddress, consume, resetRateLimits, trackedAttempts, trustedProxyHops,
} from '../lib/rate-limit.mjs';
import { startTestStore } from './helpers/http-store.mjs';
import { openAdminPage, orderPayload, placeOrder, stockOf, submitAdminForm } from './helpers/orders.mjs';

function setEnvironment(context, values) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const apply = (entries) => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(values);
  resetRateLimits();
  context.after(() => {
    apply(previous);
    resetRateLimits();
  });
}

const from = (address, headers = {}) => ({ socket: { remoteAddress: address }, headers });
const limited = { ZENMART_RATE_LIMIT: 'on', ZENMART_TRUST_PROXY: undefined };

function assertRefused(action, retryAfter) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof RateLimitError);
    assert.equal(error.status, 429);
    assert.equal(error.code, 'RATE_LIMITED');
    if (retryAfter !== undefined) assert.equal(error.retryAfter, retryAfter);
    return true;
  });
}

test('attempts beyond the limit are refused until the oldest one leaves the window', (context) => {
  setEnvironment(context, limited);
  context.mock.method(console, 'warn', () => {});
  context.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const visitor = from('203.0.113.5');
  const { limit, windowMs } = RATE_LIMITS.contact;

  for (let attempt = 1; attempt <= limit; attempt += 1) consume(visitor, ['contact']);
  assertRefused(() => consume(visitor, ['contact']), windowMs / 1000);
  assert.throws(() => consume(visitor, ['contact']), /Try again in about 60 minutes\./);

  context.mock.timers.tick(windowMs / 2);
  assertRefused(() => consume(visitor, ['contact']), windowMs / 2000);
  context.mock.timers.tick(windowMs / 2);
  consume(visitor, ['contact']);
});

test('each client and each kind of attempt has its own budget', (context) => {
  setEnvironment(context, limited);
  context.mock.method(console, 'warn', () => {});
  const first = from('203.0.113.5');
  const second = from('203.0.113.6');

  for (let attempt = 1; attempt <= RATE_LIMITS.contact.limit; attempt += 1) consume(first, ['contact']);
  assertRefused(() => consume(first, ['contact']));
  consume(second, ['contact']);
  consume(first, ['signup']);
  consume(first, ['order']);
});

test('a refused attempt is not counted in any bucket, and a client-wide cap covers every email address', (context) => {
  setEnvironment(context, limited);
  context.mock.method(console, 'warn', () => {});
  const visitor = from('203.0.113.5');
  const signIn = (email) => consume(visitor, ['login', email], ['loginClient']);

  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit; attempt += 1) signIn('a@example.test');
  for (let attempt = 1; attempt <= 20; attempt += 1) assertRefused(() => signIn('a@example.test'));
  // The ten sign-ins used ten of the client-wide attempts, and the twenty refused ones used none.
  for (let attempt = 1; attempt <= RATE_LIMITS.loginClient.limit - RATE_LIMITS.login.limit; attempt += 1) {
    signIn(`other-${attempt}@example.test`);
  }
  assertRefused(() => signIn('brand-new@example.test'));
});

test('a successful sign-in is given back, so only failures use up the budget', (context) => {
  setEnvironment(context, limited);
  context.mock.method(console, 'warn', () => {});
  const visitor = from('203.0.113.5');

  for (let attempt = 1; attempt <= RATE_LIMITS.loginClient.limit * 2; attempt += 1) {
    consume(visitor, ['login', 'a@example.test'], ['loginClient']).refund();
  }
  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit; attempt += 1) {
    consume(visitor, ['login', 'a@example.test'], ['loginClient']);
  }
  assertRefused(() => consume(visitor, ['login', 'a@example.test'], ['loginClient']));
});

test('IPv6 visitors share one budget per /64 and IPv4-mapped addresses count as IPv4', (context) => {
  setEnvironment(context, limited);
  const address = (value) => clientAddress(from(value));

  assert.equal(address('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(address('2001:db8:1:2:1::1'), address('2001:db8:1:2:aaaa:bbbb:cccc:dddd'));
  assert.notEqual(address('2001:db8:1:3::1'), address('2001:db8:1:2::1'));
  assert.equal(address('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(address('::1'), '0:0:0:0::/64');
  assert.equal(address('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(address('203.0.113.9'), '203.0.113.9');
  assert.equal(address(undefined), 'unknown');
});

test('X-Forwarded-For is believed only for the configured number of proxies, counted from the end', (context) => {
  setEnvironment(context, { ZENMART_TRUST_PROXY: undefined });
  const forwarded = (value) => ({ 'x-forwarded-for': value });
  assert.equal(clientAddress(from('10.0.0.1', forwarded('198.51.100.7'))), '10.0.0.1');

  process.env.ZENMART_TRUST_PROXY = '1';
  assert.equal(clientAddress(from('10.0.0.1', forwarded('198.51.100.7'))), '198.51.100.7');
  assert.equal(clientAddress(from('10.0.0.1', forwarded('6.6.6.6, 198.51.100.7'))), '198.51.100.7');
  assert.equal(clientAddress(from('10.0.0.1')), '10.0.0.1');

  process.env.ZENMART_TRUST_PROXY = '2';
  assert.equal(clientAddress(from('10.0.0.1', forwarded('6.6.6.6, 198.51.100.7, 10.0.0.2'))), '198.51.100.7');
  assert.equal(clientAddress(from('10.0.0.1', forwarded('198.51.100.7'))), '10.0.0.1');

  for (const value of ['yes', '-1', '1.5', '', ' ']) {
    assert.equal(trustedProxyHops({ ZENMART_TRUST_PROXY: value }), 0, JSON.stringify(value));
  }
  assert.equal(trustedProxyHops({ ZENMART_TRUST_PROXY: ' 2 ' }), 2);
  assert.equal(trustedProxyHops({}), 0);
});

test('limits can be switched off', (context) => {
  for (const value of ['off', 'OFF', ' Off ']) {
    setEnvironment(context, { ZENMART_RATE_LIMIT: value });
    const visitor = from('203.0.113.5');
    for (let attempt = 1; attempt <= RATE_LIMITS.contact.limit * 3; attempt += 1) consume(visitor, ['contact']);
    assert.equal(trackedAttempts(), 0);
  }
});

test('memory stays bounded when a flood of different clients arrives', (context) => {
  setEnvironment(context, limited);
  context.mock.method(console, 'warn', () => {});
  const address = (number) => `10.${number >> 16 & 255}.${number >> 8 & 255}.${number & 255}`;
  const total = 10_500;

  for (let number = 1; number <= total; number += 1) consume(from(address(number)), ['contact']);
  assert.ok(trackedAttempts() <= 10_000, `${trackedAttempts()} entries are tracked`);
  // The most recent clients are still remembered.
  const latest = from(address(total));
  for (let attempt = 1; attempt < RATE_LIMITS.contact.limit; attempt += 1) consume(latest, ['contact']);
  assertRefused(() => consume(latest, ['contact']));
});

async function post(store, path, json, headers) {
  const response = await store.request(path, { method: 'POST', json, headers });
  const body = await response.json();
  return { response, body };
}

const signIn = (store, email, password, headers) => post(store, '/api/login', { email, password }, headers);

test('sign-in is locked after ten wrong passwords for one email address, even for the right password', async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_RATE_LIMIT: 'on' } });
  context.mock.method(console, 'warn', () => {});
  await store.openBuyer();

  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit; attempt += 1) {
    const { response } = await signIn(store, 'buyer@zenmart.test', 'wrong password');
    assert.equal(response.status, 401, `attempt ${attempt}`);
  }
  const { response, body } = await signIn(store, 'buyer@zenmart.test', 'wrong password');
  assert.equal(response.status, 429);
  assert.equal(body.code, 'RATE_LIMITED');
  assert.match(body.message, /Try again in about 15 minutes\./);
  assert.ok(Number(response.headers.get('Retry-After')) >= 890);
  assert.ok(Number(response.headers.get('Retry-After')) <= 900);
  assert.equal(response.headers.get('Set-Cookie'), null);

  const correct = await signIn(store, 'buyer@zenmart.test', store.buyerPassword);
  assert.equal(correct.response.status, 429);
  assert.equal(correct.response.headers.get('Set-Cookie'), null);

  const another = await signIn(store, 'someone-else@zenmart.test', 'wrong password');
  assert.equal(another.response.status, 401);
});

test('successful sign-ins never lock anyone out', async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_RATE_LIMIT: 'on' } });
  context.mock.method(console, 'warn', () => {});
  await store.openBuyer();

  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit * 2; attempt += 1) await store.signInBuyer();
  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit; attempt += 1) {
    const { response } = await signIn(store, 'buyer@zenmart.test', 'wrong password');
    assert.equal(response.status, 401, `wrong password ${attempt}`);
  }
  const locked = await signIn(store, 'buyer@zenmart.test', 'wrong password');
  assert.equal(locked.response.status, 429);
});

test('the administrator sign-in form shares the sign-in budget and shows the wait time', async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_RATE_LIMIT: 'on' } });
  context.mock.method(console, 'warn', () => {});
  const form = await openAdminPage(store, '', '/admin/login');
  const attempt = (password) => submitAdminForm(store, '/admin/login', form, { email: store.admin.email, password });

  for (let count = 1; count <= RATE_LIMITS.login.limit / 2; count += 1) {
    assert.equal((await signIn(store, store.admin.email, 'wrong password')).response.status, 401);
  }
  for (let count = 1; count <= RATE_LIMITS.login.limit / 2; count += 1) {
    const response = await attempt('wrong password');
    assert.equal(response.status, 401, `form attempt ${count}`);
    await response.text();
  }

  const locked = await attempt(store.admin.password);
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('Retry-After')) > 0);
  assert.match(await locked.text(), /Too many attempts\. Try again in about 15 minutes\./);
  assert.equal(locked.headers.get('Set-Cookie')?.includes('zenmart_session'), undefined);
});

test('sign-up, contact messages and orders each have an hourly limit', async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_RATE_LIMIT: 'on' } });
  context.mock.method(console, 'warn', () => {});

  for (let count = 1; count <= RATE_LIMITS.signup.limit; count += 1) {
    const { response } = await post(store, '/api/signup', {
      name: 'Visitor', email: `visitor-${count}@zenmart.test`, password: store.buyerPassword,
    });
    assert.equal(response.status, 201, `sign-up ${count}`);
  }
  const extraSignup = await post(store, '/api/signup', {
    name: 'Visitor', email: 'visitor-extra@zenmart.test', password: store.buyerPassword,
  });
  assert.equal(extraSignup.response.status, 429);

  const message = { name: 'Visitor', email: 'visitor@zenmart.test', subject: 'Hello', message: 'Is it in stock?' };
  for (let count = 1; count <= RATE_LIMITS.contact.limit; count += 1) {
    assert.equal((await post(store, '/api/contact', message)).response.status, 201, `message ${count}`);
  }
  assert.equal((await post(store, '/api/contact', message)).response.status, 429);

  // Fixtures sign in as the administrator, which does not use up the buyers' sign-up budget.
  const admin = await store.openAdmin();
  const buyer = await store.signInBuyer('visitor-1@zenmart.test');
  const camera = await store.createProduct(admin, { stock: 30 });
  for (let count = 1; count <= RATE_LIMITS.order.limit; count += 1) await placeOrder(store, buyer, [camera]);
  assert.equal(await stockOf(store, camera.id), 30 - RATE_LIMITS.order.limit);

  const refused = await store.request('/api/orders', {
    method: 'POST', cookie: buyer, headers: { 'Idempotency-Key': 'one-order-too-many' }, json: orderPayload([camera]),
  });
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('Retry-After')) > 0);
  await refused.json();
  assert.equal(await stockOf(store, camera.id), 30 - RATE_LIMITS.order.limit);
});

test('behind a proxy each forwarded address has its own budget and a forged first entry changes nothing', async (context) => {
  const store = await startTestStore(context, {
    environment: { ZENMART_RATE_LIMIT: 'on', ZENMART_TRUST_PROXY: '1' },
  });
  context.mock.method(console, 'warn', () => {});
  const wrong = (forwardedFor) => signIn(store, 'buyer@zenmart.test', 'wrong password', { 'X-Forwarded-For': forwardedFor });

  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit; attempt += 1) {
    assert.equal((await wrong('198.51.100.1')).response.status, 401);
  }
  assert.equal((await wrong('198.51.100.1')).response.status, 429);
  assert.equal((await wrong('198.51.100.2')).response.status, 401);
  assert.equal((await wrong(`198.51.100.99, 198.51.100.1`)).response.status, 429);
});

test('without a trusted proxy a visitor cannot dodge the limit with an X-Forwarded-For header', async (context) => {
  const store = await startTestStore(context, { environment: { ZENMART_RATE_LIMIT: 'on' } });
  context.mock.method(console, 'warn', () => {});

  for (let attempt = 1; attempt <= RATE_LIMITS.login.limit; attempt += 1) {
    const { response } = await signIn(store, 'buyer@zenmart.test', 'wrong password',
      { 'X-Forwarded-For': `198.51.100.${attempt}` });
    assert.equal(response.status, 401);
  }
  const { response } = await signIn(store, 'buyer@zenmart.test', 'wrong password', { 'X-Forwarded-For': '198.51.100.200' });
  assert.equal(response.status, 429);
});

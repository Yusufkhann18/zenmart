import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleAdmin } from '../../lib/admin.mjs';
import { handleApi } from '../../lib/api.mjs';
import { resetRateLimits } from '../../lib/rate-limit.mjs';

const buyerPassword = 'Zenmart buyer fixture password';

// `environment` overrides the defaults, for example { ZENMART_RATE_LIMIT: 'on' } to test the request limits.
// Request limits are off by default so fixtures can sign in and place many orders from one address.
export async function startTestStore(test, { environment = {} } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zenmart-test-'));
  const admin = { email: 'admin@zenmart.test', password: 'Zenmart fixture password' };
  const settings = {
    MONGODB_URI: undefined,
    NODE_ENV: undefined,
    ZENMART_ADMIN_EMAIL: admin.email,
    ZENMART_ADMIN_PASSWORD: admin.password,
    ZENMART_DATA_FILE: join(directory, 'store.json'),
    ZENMART_PRODUCT_UPLOAD_DIR: join(directory, 'uploads'),
    ZENMART_RATE_LIMIT: 'off',
    ZENMART_SECURE_COOKIES: undefined,
    ZENMART_SEED_DEMO: undefined,
    ZENMART_TRUST_PROXY: undefined,
    ...environment,
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  const updateEnvironment = (values) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  updateEnvironment(settings);
  resetRateLimits();

  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const route = url.pathname.startsWith('/admin/') || url.pathname === '/admin' ? handleAdmin : handleApi;
    return route(request, response, url);
  });
  test.after(async () => {
    try {
      if (server.listening) await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    } finally {
      updateEnvironment(previous);
      resetRateLimits();
      await rm(directory, { recursive: true, force: true });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function request(path, { cookie, json, headers, body, ...options } = {}) {
    const requestHeaders = new Headers(headers);
    requestHeaders.set('Origin', origin);
    if (cookie) requestHeaders.set('Cookie', cookie);
    if (json !== undefined) {
      requestHeaders.set('Content-Type', 'application/json');
      body = JSON.stringify(json);
    }
    return fetch(new URL(path, origin), { redirect: 'manual', ...options, headers: requestHeaders, body });
  }

  async function openSession(path, credentials, expectedStatus) {
    const response = await request(path, { method: 'POST', json: credentials });
    assert.equal(response.status, expectedStatus);
    await response.json();
    const cookie = response.headers.get('Set-Cookie');
    assert.ok(cookie?.startsWith('zenmart_session='));
    return cookie.split(';', 1)[0];
  }

  return {
    request,
    openAdmin: () => openSession('/api/login', admin, 200),
    openBuyer: (email = 'buyer@zenmart.test') => openSession('/api/signup', {
      name: 'Checkout Fixture', email, password: buyerPassword,
    }, 201),
    // A second, independent session for a buyer that already signed up.
    signInBuyer: (email = 'buyer@zenmart.test') => openSession('/api/login', { email, password: buyerPassword }, 200),
    buyerPassword,
    directory,
    admin,
    async createProduct(cookie, overrides = {}) {
      const response = await request('/api/admin/products', {
        method: 'POST', cookie,
        json: { name: 'Fixture Camera', category: 'cameras', price: 89_000, stock: 2, ...overrides },
      });
      const result = await response.json();
      assert.equal(response.status, 201, result.message);
      return result.product;
    },
    async getProduct(id) {
      const response = await request(`/api/products/${id}`);
      assert.equal(response.status, 200);
      return (await response.json()).product;
    },
  };
}

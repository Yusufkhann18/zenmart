import {
  SESSION_AGE, StoreError, checkStore, createInquiry, createOrder, getOrder, getProduct, getSession, listOrders,
  listProducts, listAdminUsers, login, logout, saveProduct, signup, updateAdminUserStatus, updateMember, updateOrder,
} from './store.mjs';

import { logError } from './log.mjs';
import { saveProductUpload, serveProductImage } from './product-images.mjs';
import { consume, normalizedEmail } from './rate-limit.mjs';

const COOKIE_NAME = 'zenmart_session';
const MAX_BODY = 64 * 1024;

export function sessionToken(request) {
  const cookie = request.headers.cookie?.split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${COOKIE_NAME}=`));
  const token = cookie?.slice(COOKIE_NAME.length + 1);
  return token && /^[0-9a-f]{64}$/.test(token) ? token : null;
}

export function sessionCookie(request, token, maxAge) {
  const secure = request.socket.encrypted || process.env.ZENMART_SECURE_COOKIES === '1';
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function json(response, status, body, headers = {}) {
  const result = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(result),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(result);
}

async function body(request) {
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    request.resume();
    throw new StoreError(415, 'Send the request body as JSON.');
  }
  if (Number(request.headers['content-length']) > MAX_BODY) {
    request.resume();
    throw new StoreError(413, 'The request body is too large.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) {
      request.resume();
      throw new StoreError(413, 'The request body is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch {
    throw new StoreError(400, 'Enter a valid JSON object.');
  }
}

function pathParts(pathname) {
  try {
    return pathname.replace(/\/$/, '').slice(1).split('/').map(decodeURIComponent);
  } catch {
    throw new StoreError(400, 'This request path is invalid.');
  }
}

function productQuery(parameters) {
  return {
    q: parameters.get('q') ?? '',
    category: parameters.get('category'),
    sort: parameters.get('sort'),
  };
}

async function saveAdminProduct(request, token, id) {
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'multipart/form-data') return saveProduct(token, await body(request), id);

  const member = await getSession(token);
  if (member?.role !== 'ADMIN') {
    request.resume();
    if (!member) throw new StoreError(401, 'Sign in to continue.');
    throw new StoreError(403, 'Administrator access is required.');
  }
  return saveProductUpload(request, (product, images) => saveProduct(token, product, id, images));
}

export function requireSameOrigin(request) {
  if (request.method === 'GET') return;
  const site = request.headers['sec-fetch-site'];
  const origin = request.headers.origin;
  if (site === 'same-origin') return;
  if (site !== 'cross-site' && site !== 'same-site') {
    if (!origin) return;
    const protocol = request.socket.encrypted || process.env.ZENMART_SECURE_COOKIES === '1' ? 'https:' : 'http:';
    try {
      const expected = new URL(`${protocol}//${request.headers.host}`);
      if (origin === expected.origin) return;
    } catch {
      // An invalid host is rejected with the same response as a mismatched origin.
    }
  }
  request.resume();
  throw new StoreError(403, 'This request must come from the Zenmart storefront.');
}

export async function handleApi(request, response, url) {
  try {
    const [prefix, endpoint, key, id, ...extra] = pathParts(url.pathname);
    const { method } = request;
    const token = sessionToken(request);
    if (prefix !== 'api' || extra.length || key === '' || id === '') {
      request.resume();
      return json(response, 404, { message: 'This API endpoint was not found.' });
    }
    if (endpoint === 'product-images' && key && !id && (method === 'GET' || method === 'HEAD')) {
      return await serveProductImage(response, key, method);
    }
    if (endpoint === 'health' && !key && (method === 'GET' || method === 'HEAD')) {
      // For uptime monitors: 200 only while the data file or MongoDB can be read.
      try {
        return json(response, 200, { status: 'ok', storage: await checkStore() });
      } catch (error) {
        logError('health-check-failed', error);
        return json(response, 503, { status: 'unavailable' });
      }
    }
    requireSameOrigin(request);

    if (endpoint === 'products' && method === 'GET' && !id) {
      if (key) return json(response, 200, { product: await getProduct(key) });
      return json(response, 200, { products: await listProducts(productQuery(url.searchParams)) });
    }
    if (!key && endpoint === 'session') {
      if (method === 'GET') return json(response, 200, { member: await getSession(token) });
      if (method === 'PATCH') return json(response, 200, { member: await updateMember(token, await body(request)) });
    }
    if (!key && method === 'POST' && (endpoint === 'signup' || endpoint === 'login')) {
      const credentials = await body(request);
      const attempt = endpoint === 'signup'
        ? consume(request, ['signup'])
        : consume(request, ['login', normalizedEmail(credentials.email)], ['loginClient']);
      const authenticate = endpoint === 'signup' ? signup : login;
      const session = await authenticate(credentials, token);
      if (endpoint === 'login') attempt.refund();
      return json(response, endpoint === 'signup' ? 201 : 200, { member: session.member }, {
        'Set-Cookie': sessionCookie(request, session.token, SESSION_AGE),
      });
    }
    if (!key && endpoint === 'logout' && method === 'POST') {
      request.resume();
      await logout(token);
      return json(response, 200, { member: null }, { 'Set-Cookie': sessionCookie(request, '', 0) });
    }
    if (!key && endpoint === 'contact' && method === 'POST') {
      const message = await body(request);
      consume(request, ['contact']);
      return json(response, 201, { inquiry: await createInquiry(message) });
    }
    if (endpoint === 'orders' && !id) {
      if (!key && method === 'GET') {
        return json(response, 200, { orders: await listOrders(token, url.searchParams.get('status')) });
      }
      if (!key && method === 'POST') {
        const details = await body(request);
        consume(request, ['order']);
        const order = await createOrder(token, details, request.headers['idempotency-key']);
        return json(response, 201, { order });
      }
      if (key && method === 'GET') return json(response, 200, { order: await getOrder(token, key) });
      if (key && method === 'PATCH') {
        const { status } = await body(request);
        return json(response, 200, { order: await updateOrder(token, key, status) });
      }
    }
    if (endpoint === 'admin') {
      if (key === 'users') {
        if (!id && method === 'GET') return json(response, 200, { users: await listAdminUsers(token) });
        if (id && method === 'PATCH') {
          const { status } = await body(request);
          return json(response, 200, { user: await updateAdminUserStatus(token, id, status) });
        }
      }
      if (key === 'products') {
        if (!id && method === 'GET') {
          return json(response, 200, { products: await listProducts(productQuery(url.searchParams), true, token) });
        }
        if (!id && method === 'POST') return json(response, 201, { product: await saveAdminProduct(request, token) });
        if (id && method === 'PATCH') return json(response, 200, { product: await saveAdminProduct(request, token, id) });
      }
      if (key === 'orders') {
        if (!id && method === 'GET') {
          return json(response, 200, { orders: await listOrders(token, url.searchParams.get('status'), true) });
        }
        if (id && method === 'PATCH') {
          const { status } = await body(request);
          return json(response, 200, { order: await updateOrder(token, id, status, true) });
        }
      }
    }
    request.resume();
    return json(response, 404, { message: 'This API endpoint was not found.' });
  } catch (error) {
    if (error instanceof StoreError) {
      const headers = error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {};
      return json(response, error.status, { message: error.message, code: error.code }, headers);
    }
    logError('api-request-failed', error, { method: request.method, path: url.pathname });
    return json(response, 500, { message: 'The store could not complete your request.' });
  }
}

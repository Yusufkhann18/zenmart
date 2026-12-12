import assert from 'node:assert/strict';
import { shippingFor } from '../../shared/currency.js';

export function orderPayload(products, quantity = 1) {
  const subtotal = products.reduce((total, product) => total + product.price * quantity, 0);
  return {
    items: products.map(({ id, price }) => ({ id, quantity, expectedUnitPrice: price })),
    expectedTotal: subtotal + shippingFor(subtotal),
    shipping: {
      name: 'Order Fixture', email: 'buyer@zenmart.test', address: '1 Test Street',
      city: 'Test City', postalCode: '00000', country: 'South Korea',
    },
    paymentMethod: 'delivery',
  };
}

let sequence = 0;

export async function placeOrder(store, cookie, products, quantity = 1) {
  const response = await store.request('/api/orders', {
    method: 'POST',
    cookie,
    headers: { 'Idempotency-Key': `fixture-order-${++sequence}` },
    json: orderPayload(products, quantity),
  });
  const result = await response.json();
  assert.equal(response.status, 201, result.message);
  return result.order;
}

export function changeOrder(store, cookie, id, status, admin = false) {
  return store.request(`/api/${admin ? 'admin/' : ''}orders/${id}`, { method: 'PATCH', cookie, json: { status } });
}

export async function readOrder(store, cookie, id) {
  const response = await store.request(`/api/orders/${id}`, { cookie });
  assert.equal(response.status, 200);
  return (await response.json()).order;
}

export async function stockOf(store, id) {
  return (await store.getProduct(id)).stock;
}

export async function pointsOf(store, cookie) {
  const response = await store.request('/api/session', { cookie });
  assert.equal(response.status, 200);
  return (await response.json()).member.points;
}

// Opens a server-rendered admin page and returns what a browser would send back with a form.
export async function openAdminPage(store, cookie, path) {
  const response = await store.request(path, { cookie });
  assert.equal(response.status, 200);
  const page = await response.text();
  const nonce = response.headers.getSetCookie().find((value) => value.startsWith('zenmart_admin_form='));
  const csrf = /name="_csrf" value="([a-f0-9]+)"/.exec(page)?.[1];
  assert.ok(csrf, 'The admin page must include a form token');
  return { cookie: [cookie, nonce?.split(';', 1)[0]].filter(Boolean).join('; '), csrf, page };
}

export function submitAdminForm(store, path, form, fields) {
  return store.request(path, {
    method: 'POST',
    cookie: form.cookie,
    body: new URLSearchParams({ _csrf: form.csrf, ...fields }),
  });
}

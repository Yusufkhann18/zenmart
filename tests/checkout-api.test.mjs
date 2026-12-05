import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shippingFor } from '../shared/currency.js';
import { startTestStore } from './helpers/http-store.mjs';

function checkout(products) {
  const subtotal = products.reduce((total, product) => total + product.price, 0);
  return {
    items: products.map(({ id, price }) => ({ id, quantity: 1, expectedUnitPrice: price })),
    expectedTotal: subtotal + shippingFor(subtotal),
    shipping: {
      name: 'Checkout Fixture', email: 'buyer@zenmart.test', address: '1 Test Street',
      city: 'Test City', postalCode: '00000', country: 'South Korea',
    },
    paymentMethod: 'delivery',
  };
}

function placeOrder(store, cookie, key, json) {
  return store.request('/api/orders', { method: 'POST', cookie, headers: { 'Idempotency-Key': key }, json });
}

async function buyerOrders(store, cookie) {
  const response = await store.request('/api/orders', { cookie });
  assert.equal(response.status, 200);
  return (await response.json()).orders;
}

test('a stale unit quote cannot be accepted even when the total is unchanged', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin);
  const accessory = await store.createProduct(admin, { name: 'Fixture Accessory', price: 10_000 });
  const displayed = checkout([camera, accessory]);

  for (const [product, price] of [[camera, 91_000], [accessory, 8_000]]) {
    const response = await store.request(`/api/admin/products/${product.id}`, {
      method: 'PATCH', cookie: admin, json: { price },
    });
    assert.equal(response.status, 200);
    await response.json();
  }

  const stale = await placeOrder(store, buyer, 'stale-units', displayed);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'PRICE_CHANGED');
  assert.equal((await store.getProduct(camera.id)).stock, 2);
  assert.equal((await store.getProduct(accessory.id)).stock, 2);
  assert.deepEqual(await buyerOrders(store, buyer), []);

  const reviewed = checkout(await Promise.all([camera, accessory].map(({ id }) => store.getProduct(id))));
  assert.equal(reviewed.expectedTotal, displayed.expectedTotal);
  const accepted = await placeOrder(store, buyer, 'reviewed-units', reviewed);
  assert.equal(accepted.status, 201);
  const { order } = await accepted.json();
  assert.equal(order.total, reviewed.expectedTotal);
  assert.deepEqual(order.items.map(({ price }) => price), [91_000, 8_000]);
  assert.equal((await store.getProduct(camera.id)).stock, 1);
  assert.equal((await store.getProduct(accessory.id)).stock, 1);
  assert.equal((await buyerOrders(store, buyer)).length, 1);
});

test('checkout rejects a stale total including shipping, and invalid or missing quote fields', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin);
  const reviewed = checkout([camera]);

  const stale = await placeOrder(store, buyer, 'wrong-delivery-total', { ...reviewed, expectedTotal: 89_000 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'PRICE_CHANGED');

  for (const [index, body] of [
    { ...reviewed, expectedTotal: undefined },
    { ...reviewed, expectedTotal: String(reviewed.expectedTotal) },
    { ...reviewed, items: [{ id: camera.id, quantity: 1 }] },
    { ...reviewed, items: [{ id: camera.id, quantity: 1, expectedUnitPrice: 89_000.5 }] },
  ].entries()) {
    const invalid = await placeOrder(store, buyer, `invalid-quote-${index}`, body);
    assert.equal(invalid.status, 400);
    await invalid.json();
  }

  assert.equal((await store.getProduct(camera.id)).stock, 2);
  assert.deepEqual(await buyerOrders(store, buyer), []);
  const accepted = await placeOrder(store, buyer, 'reviewed-delivery-total', reviewed);
  assert.equal(accepted.status, 201);
  const { order } = await accepted.json();
  assert.equal(order.delivery, 6_590);
  assert.equal(order.total, 95_590);
});

test('retry after a lost receipt returns the existing order after the last unit sells and the price changes', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 1 });
  const submitted = checkout([camera]);

  const discarded = await placeOrder(store, buyer, 'receipt-lost', submitted);
  assert.equal(discarded.status, 201);
  await discarded.body.cancel();
  const [committed] = await buyerOrders(store, buyer);
  assert.equal((await store.getProduct(camera.id)).stock, 0);

  const change = await store.request(`/api/admin/products/${camera.id}`, {
    method: 'PATCH', cookie: admin, json: { price: 150_000 },
  });
  assert.equal(change.status, 200);
  await change.json();

  const retry = await placeOrder(store, buyer, 'receipt-lost', submitted);
  assert.equal(retry.status, 201);
  const { order } = await retry.json();
  assert.equal(order.id, committed.id);
  assert.equal(order.total, 95_590);

  const previousRequestFormat = await placeOrder(store, buyer, 'receipt-lost', {
    shipping: submitted.shipping, items: [{ id: camera.id, quantity: 1 }],
  });
  assert.equal(previousRequestFormat.status, 201);
  assert.equal((await previousRequestFormat.json()).order.id, committed.id);

  assert.equal((await store.getProduct(camera.id)).stock, 0);
  assert.deepEqual((await buyerOrders(store, buyer)).map(({ id }) => id), [committed.id]);
});

test('concurrent submissions from the same buyer and attempt reserve one unit only', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin);
  const submitted = checkout([camera]);

  const responses = await Promise.all([
    placeOrder(store, buyer, 'parallel-checkout', submitted),
    placeOrder(store, buyer, 'parallel-checkout', submitted),
  ]);
  assert.deepEqual(responses.map(({ status }) => status), [201, 201]);
  const [{ order: first }, { order: second }] = await Promise.all(responses.map((response) => response.json()));
  assert.equal(first.id, second.id);
  assert.equal((await store.getProduct(camera.id)).stock, 1);
  assert.deepEqual((await buyerOrders(store, buyer)).map(({ id }) => id), [first.id]);
});

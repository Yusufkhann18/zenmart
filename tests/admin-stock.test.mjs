import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { shippingFor } from '../shared/currency.js';
import { startTestStore } from './helpers/http-store.mjs';

async function openEditor(store, path, cookie) {
  const response = await store.request(path, { cookie });
  assert.equal(response.status, 200);
  const content = await response.text();
  const nonce = response.headers.getSetCookie().find((value) => value.startsWith('zenmart_admin_form='));
  const csrf = /name="_csrf" value="([a-f0-9]+)"/.exec(content)?.[1];
  assert.ok(csrf, 'The BSSR page must include a form token');
  return {
    cookie: nonce ? `${cookie}; ${nonce.split(';', 1)[0]}` : cookie,
    csrf,
    expectedStock: /name="expectedStock" value="(\d+)"/.exec(content)?.[1],
  };
}

function submitEditor(store, path, editor, fields, image) {
  const form = new FormData();
  const values = { _csrf: editor.csrf, name: 'Stock Regression Camera', category: 'cameras', status: 'ACTIVE', ...fields };
  if (editor.expectedStock !== undefined) values.expectedStock = editor.expectedStock;
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  if (image) form.set('productImages', image, 'camera.png');
  return store.request(path, { method: 'POST', cookie: editor.cookie, body: form });
}

test('BSSR edits preserve checkout stock and reject stale stock changes', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const addEditor = await openEditor(store, '/admin/products/new', admin);
  assert.equal(addEditor.expectedStock, undefined);
  const created = await submitEditor(store, '/admin/products', addEditor, { price: 89_000, stock: 8 });
  assert.equal(created.status, 303);
  assert.equal(created.headers.get('Location'), '/admin/products?saved=new');

  const search = await store.request('/api/admin/products?q=Stock+Regression+Camera', { cookie: admin });
  assert.equal(search.status, 200);
  const { products } = await search.json();
  assert.equal(products.length, 1);
  const [{ id }] = products;
  const editPath = `/admin/products/${id}`;
  const staleEditor = await openEditor(store, `${editPath}/edit`, addEditor.cookie);
  assert.equal(staleEditor.expectedStock, '8');

  const purchase = await store.request('/api/orders', {
    method: 'POST', cookie: buyer, headers: { 'Idempotency-Key': 'stock-regression-attempt' },
    json: {
      items: [{ id, quantity: 2, expectedUnitPrice: 89_000 }],
      expectedTotal: 178_000 + shippingFor(178_000),
      shipping: { name: 'Buyer Fixture', email: 'buyer@zenmart.test', address: 'Fixture address', city: 'Fixture city', postalCode: '00000' },
    },
  });
  assert.equal(purchase.status, 201, (await purchase.json()).message);
  assert.equal((await store.getProduct(id)).stock, 6);

  const conflict = await submitEditor(store, editPath, staleEditor, { price: 91_000, stock: 12 });
  assert.equal(conflict.status, 409);
  const conflictPage = await conflict.text();
  assert.match(conflictPage, /Stock changed while this form was open/);
  assert.ok(conflictPage.includes(`href="${editPath}/edit">Reload current product details`));
  const afterConflict = await store.getProduct(id);
  assert.equal(afterConflict.price, 89_000);
  assert.equal(afterConflict.stock, 6);

  const file = await readFile(new URL('../public/design/hero-tv.png', import.meta.url));
  const saved = await submitEditor(store, editPath, staleEditor, { price: 91_000, stock: 8 }, new Blob([file], { type: 'image/png' }));
  assert.equal(saved.status, 303);
  const edited = await store.getProduct(id);
  assert.equal(edited.price, 91_000);
  assert.equal(edited.stock, 6);
  assert.match(edited.image, /^\/api\/product-images\/.*\.png$/);
  const image = await store.request(edited.image, { method: 'HEAD' });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('Content-Type'), 'image/png');

  const oldForm = { ...staleEditor, expectedStock: undefined };
  const outdated = await submitEditor(store, editPath, oldForm, { price: 92_000, stock: 8 });
  assert.equal(outdated.status, 409);
  assert.match(await outdated.text(), /This product form is out of date/);
  assert.equal((await store.getProduct(id)).stock, 6);

  const freshEditor = await openEditor(store, `${editPath}/edit`, staleEditor.cookie);
  assert.equal(freshEditor.expectedStock, '6');
  const outcomes = await Promise.all([9, 10].map((stock) => submitEditor(store, editPath, freshEditor, {
    price: 91_000, stock, image: edited.image,
  })));
  assert.deepEqual(outcomes.map((response) => response.status).sort(), [303, 409]);
  const winningQuantity = outcomes[0].status === 303 ? 9 : 10;
  assert.equal((await store.getProduct(id)).stock, winningQuantity);
});

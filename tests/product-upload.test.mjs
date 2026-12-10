import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { startTestStore } from './helpers/http-store.mjs';
import { png, uploadForm, webp } from './helpers/images.mjs';

function createWithImages(store, cookie, product, files) {
  return store.request('/api/admin/products', { method: 'POST', cookie, body: uploadForm(product, files) });
}

async function storedImages() {
  try {
    return await readdir(process.env.ZENMART_PRODUCT_UPLOAD_DIR);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// The test store starts with the demo catalog, so compare against the product this test tried to add.
async function catalogHas(store, admin, name) {
  const response = await store.request('/api/admin/products', { cookie: admin });
  assert.equal(response.status, 200);
  return (await response.json()).products.some((product) => product.name === name);
}

const fixture = { name: 'Upload Camera', category: 'cameras', price: 89_000, stock: 3 };

test('a single WebP upload is saved, listed in the shop and served byte for byte', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();

  const response = await createWithImages(store, admin, fixture, [{ bytes: webp, type: 'image/webp', name: 'camera.webp' }]);
  assert.equal(response.status, 201);
  const { product } = await response.json();
  assert.match(product.image, /^\/api\/product-images\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$/);
  assert.deepEqual(product.images, [product.image]);

  const shop = await store.request('/api/products?q=Upload+Camera');
  const [listed] = (await shop.json()).products;
  assert.equal(listed.id, product.id);
  assert.equal(listed.image, product.image);

  const image = await store.request(product.image);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('Content-Type'), 'image/webp');
  assert.match(image.headers.get('Cache-Control'), /immutable/);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), webp);
  const head = await store.request(product.image, { method: 'HEAD' });
  assert.equal(head.status, 200);

  const files = await storedImages();
  assert.deepEqual(files, [product.image.split('/').pop()]);
  const saved = JSON.parse(await readFile(process.env.ZENMART_DATA_FILE, 'utf8'));
  assert.equal(saved.products.find(({ id }) => id === product.id).image, product.image);
});

test('a PNG upload becomes the cover, and a later image-free edit keeps it', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const created = await createWithImages(store, admin, fixture, [{ bytes: png, type: 'image/png', name: 'camera.png' }]);
  assert.equal(created.status, 201);
  const { product } = await created.json();
  assert.match(product.image, /\.png$/);

  const renamed = await store.request(`/api/admin/products/${product.id}`, {
    method: 'PATCH', cookie: admin, json: { name: 'Renamed Camera' },
  });
  assert.equal(renamed.status, 200);
  const after = (await renamed.json()).product;
  assert.equal(after.name, 'Renamed Camera');
  assert.equal(after.image, product.image);
  assert.equal((await store.request(product.image)).status, 200);
  assert.equal((await storedImages()).length, 1);
});

test('a file that is not a real image is rejected and leaves nothing behind', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const notAnImage = Buffer.from('<script>alert(1)</script>');

  for (const [bytes, type, name] of [
    [notAnImage, 'image/png', 'camera.png'],
    [webp.subarray(0, webp.length - 4), 'image/webp', 'broken.webp'],
    [Buffer.alloc(0), 'image/png', 'empty.png'],
  ]) {
    const response = await createWithImages(store, admin, fixture, [{ bytes, type, name }]);
    assert.equal(response.status, 400, name);
    await response.json();
  }
  assert.deepEqual(await storedImages(), []);
  assert.equal(await catalogHas(store, admin, fixture.name), false);
});

test('invalid product details remove the image that was just written', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const response = await createWithImages(store, admin, { ...fixture, price: -5 },
    [{ bytes: webp, type: 'image/webp', name: 'camera.webp' }]);
  assert.equal(response.status, 400);
  await response.json();
  assert.deepEqual(await storedImages(), []);
  assert.equal(await catalogHas(store, admin, fixture.name), false);
});

test('uploads are limited to five images and to signed-in administrators', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const image = { bytes: webp, type: 'image/webp', name: 'camera.webp' };

  const tooMany = await createWithImages(store, admin, fixture, Array.from({ length: 6 }, () => image));
  assert.equal(tooMany.status, 400);
  assert.match((await tooMany.json()).message, /up to 5/);

  const asBuyer = await createWithImages(store, buyer, fixture, [image]);
  assert.equal(asBuyer.status, 403);
  await asBuyer.json();
  const anonymous = await createWithImages(store, undefined, fixture, [image]);
  assert.equal(anonymous.status, 401);
  await anonymous.json();

  assert.deepEqual(await storedImages(), []);
  assert.equal(await catalogHas(store, admin, fixture.name), false);

  const five = await createWithImages(store, admin, fixture, Array.from({ length: 5 }, () => image));
  assert.equal(five.status, 201);
  assert.equal((await five.json()).product.images.length, 5);
  assert.equal((await storedImages()).length, 5);
});

test('only stored image names are served, and unknown or unsafe names return 404', async (t) => {
  const store = await startTestStore(t);
  for (const name of ['missing.webp', '..%2F..%2Fstore.json', '11111111-1111-1111-1111-111111111111.webp',
    '11111111-1111-1111-1111-111111111111.svg']) {
    const response = await store.request(`/api/product-images/${name}`);
    assert.equal(response.status, 404, name);
    await response.json();
  }
});

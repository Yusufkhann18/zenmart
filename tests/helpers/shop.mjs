import assert from 'node:assert/strict';
import { uploadForm, webp } from './images.mjs';
import { placeOrder } from './orders.mjs';

// A small shop: a photographed product, a plain one, a customer account with one open order and a contact message.
export async function populateShop(store) {
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const upload = await store.request('/api/admin/products', {
    method: 'POST',
    cookie: admin,
    body: uploadForm({ name: 'Photo Camera', category: 'cameras', price: 89_000, stock: 5 },
      [{ bytes: webp, type: 'image/webp', name: 'camera.webp' }]),
  });
  assert.equal(upload.status, 201);
  const photoCamera = (await upload.json()).product;
  const plainCamera = await store.createProduct(admin, { name: 'Plain Camera', stock: 4 });
  const order = await placeOrder(store, buyer, [photoCamera, plainCamera]);
  const message = await store.request('/api/contact', {
    method: 'POST', json: { name: 'Visitor', email: 'visitor@zenmart.test', subject: 'Hello', message: 'Is it in stock?' },
  });
  assert.equal(message.status, 201);
  return { admin, buyer, photoCamera, plainCamera, order };
}

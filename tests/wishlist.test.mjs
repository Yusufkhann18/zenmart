import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getWishlistProducts } from '../src/wishlist.js';
import { startTestStore } from './helpers/http-store.mjs';

test('the wishlist only counts saved public products through deletion and reactivation', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const camera = await store.createProduct(admin);
  const soldOut = await store.createProduct(admin, { name: 'Sold out fixture', stock: 0 });
  await store.createProduct(admin, { name: 'Unsaved fixture' });
  const savedIds = [camera.id, soldOut.id, camera.id, 'old-catalog-id'];

  async function assertWishlist(expectedIds) {
    const response = await store.request('/api/products');
    assert.equal(response.status, 200);
    const { products } = await response.json();
    const wishlistProducts = getWishlistProducts(products, savedIds);
    assert.deepEqual(wishlistProducts.map(({ id }) => id).sort(), [...expectedIds].sort());
    assert.equal(wishlistProducts.length, expectedIds.length);
  }

  await assertWishlist([camera.id, soldOut.id]);
  for (const [status, expectedIds] of [
    ['PAUSED', [soldOut.id]],
    ['DELETED', [soldOut.id]],
    ['ACTIVE', [camera.id, soldOut.id]],
  ]) {
    const updated = await store.request(`/api/admin/products/${camera.id}`, {
      method: 'PATCH', cookie: admin, json: { status },
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).product.status, status);
    await assertWishlist(expectedIds);
  }
});

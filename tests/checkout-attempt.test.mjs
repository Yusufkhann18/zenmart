import assert from 'node:assert/strict';
import test from 'node:test';
import { beginCheckoutAttempt, forgetCheckoutAttempt, readCheckoutAttempt } from '../src/checkout-attempt.js';

function tabStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

const submitted = {
  items: [{ id: 'scratch-camera', quantity: 1, expectedUnitPrice: 89000 }],
  expectedTotal: 95590,
  shipping: { address: 'Original QA address' },
  paymentMethod: 'delivery',
};

test('a fresh checkout mount reuses the same key and exact submitted data after reload', () => {
  const storage = tabStorage();
  const original = beginCheckoutAttempt('buyer', submitted, storage);
  const afterReload = readCheckoutAttempt('buyer', storage);
  assert.deepEqual(afterReload, original);
  assert.notEqual(afterReload.body, original.body);

  const reconsidered = { ...submitted, expectedTotal: 97590, shipping: { address: 'Different QA address' } };
  assert.deepEqual(beginCheckoutAttempt('buyer', reconsidered, storage), original);

  forgetCheckoutAttempt('buyer', storage);
  assert.equal(readCheckoutAttempt('buyer', storage), null);
  const newAttempt = beginCheckoutAttempt('buyer', reconsidered, storage);
  assert.notEqual(newAttempt.key, original.key);
  assert.deepEqual(newAttempt.body, reconsidered);
});

test('a pending checkout cannot be resumed by another signed-in buyer', () => {
  const storage = tabStorage();
  const first = beginCheckoutAttempt('buyer-one', submitted, storage);
  assert.equal(readCheckoutAttempt('buyer-two', storage), null);
  assert.equal(readCheckoutAttempt(null, storage), null);
  const second = beginCheckoutAttempt('buyer-two', submitted, storage);
  assert.notEqual(second.key, first.key);
  forgetCheckoutAttempt('buyer-two', storage);
  assert.deepEqual(readCheckoutAttempt('buyer-one', storage), first);
});

test('checkout cannot create a new attempt when the tab cannot persist it', () => {
  const storage = { ...tabStorage(), setItem: () => { throw new Error('Storage is disabled'); } };
  assert.throws(() => beginCheckoutAttempt('buyer', submitted, storage), /Storage is disabled/);
  assert.equal(readCheckoutAttempt('buyer', storage), null);
});

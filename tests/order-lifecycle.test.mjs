import assert from 'node:assert/strict';
import test from 'node:test';
import { startTestStore } from './helpers/http-store.mjs';
import {
  changeOrder, openAdminPage, placeOrder, pointsOf, readOrder, stockOf, submitAdminForm,
} from './helpers/orders.mjs';

test('confirming awards one point once, and finishing or repeating changes no stock or points', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 3 });
  const order = await placeOrder(store, buyer, [camera]);
  assert.equal(order.status, 'PAUSE');
  assert.equal(await stockOf(store, camera.id), 2);
  assert.equal(await pointsOf(store, buyer), 0);

  for (const attempt of [1, 2]) {
    const confirmed = await changeOrder(store, buyer, order.id, 'PROCESS');
    assert.equal(confirmed.status, 200, `confirmation ${attempt}`);
    assert.equal((await confirmed.json()).order.status, 'PROCESS');
    assert.equal(await pointsOf(store, buyer), 1);
  }

  const finished = await changeOrder(store, buyer, order.id, 'FINISH');
  assert.equal(finished.status, 200);
  assert.equal((await finished.json()).order.status, 'FINISH');

  const lateCancel = await changeOrder(store, buyer, order.id, 'DELETE');
  assert.equal(lateCancel.status, 409);
  await lateCancel.json();
  assert.equal((await readOrder(store, buyer, order.id)).status, 'FINISH');
  assert.equal(await stockOf(store, camera.id), 2);
  assert.equal(await pointsOf(store, buyer), 1);
});

test('cancelling restocks once, even when the cancellation is repeated or sent in parallel', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 5 });

  const first = await placeOrder(store, buyer, [camera], 2);
  assert.equal(await stockOf(store, camera.id), 3);
  const cancelled = await changeOrder(store, buyer, first.id, 'DELETE');
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).order.status, 'DELETE');
  assert.equal(await stockOf(store, camera.id), 5);

  const repeated = await changeOrder(store, buyer, first.id, 'DELETE');
  assert.equal(repeated.status, 200);
  await repeated.json();
  assert.equal(await stockOf(store, camera.id), 5);

  const second = await placeOrder(store, buyer, [camera], 2);
  assert.equal(await stockOf(store, camera.id), 3);
  const responses = await Promise.all([1, 2, 3].map(() => changeOrder(store, buyer, second.id, 'DELETE')));
  assert.deepEqual(responses.map(({ status }) => status), [200, 200, 200]);
  await Promise.all(responses.map((response) => response.json()));
  assert.equal(await stockOf(store, camera.id), 5);
  assert.equal(await pointsOf(store, buyer), 0);
});

test('a confirmation and a cancellation sent together leave one consistent outcome', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 10 });
  let stock = 10;
  let points = 0;

  for (let round = 1; round <= 6; round += 1) {
    const order = await placeOrder(store, buyer, [camera]);
    stock -= 1;
    const [confirm, cancel] = await Promise.all([
      changeOrder(store, buyer, order.id, 'PROCESS'),
      changeOrder(store, buyer, order.id, 'DELETE'),
    ]);
    assert.deepEqual([confirm.status, cancel.status].sort(), [200, 409], `round ${round}`);
    await Promise.all([confirm.json(), cancel.json()]);

    const settled = await readOrder(store, buyer, order.id);
    if (confirm.status === 200) {
      assert.equal(settled.status, 'PROCESS');
      points += 1;
    } else {
      assert.equal(settled.status, 'DELETE');
      stock += 1;
    }
    assert.equal(await stockOf(store, camera.id), stock, `stock after round ${round}`);
    assert.equal(await pointsOf(store, buyer), points, `points after round ${round}`);
  }
});

test('an order cannot skip confirmation or be reopened, and other buyers cannot touch it', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const stranger = await store.openBuyer('stranger@zenmart.test');
  const camera = await store.createProduct(admin, { stock: 4 });
  const order = await placeOrder(store, buyer, [camera]);

  for (const status of ['FINISH', 'BOGUS', undefined]) {
    const response = await changeOrder(store, buyer, order.id, status);
    assert.equal(response.status, 409, String(status));
    await response.json();
  }
  assert.equal((await readOrder(store, buyer, order.id)).status, 'PAUSE');

  const hidden = await store.request(`/api/orders/${order.id}`, { cookie: stranger });
  assert.equal(hidden.status, 404);
  await hidden.json();
  const blocked = await changeOrder(store, stranger, order.id, 'DELETE');
  assert.equal(blocked.status, 404);
  await blocked.json();
  const forbidden = await changeOrder(store, stranger, order.id, 'DELETE', true);
  assert.equal(forbidden.status, 403);
  await forbidden.json();
  const anonymous = await changeOrder(store, undefined, order.id, 'DELETE');
  assert.equal(anonymous.status, 401);
  await anonymous.json();
  assert.equal(await stockOf(store, camera.id), 3);

  const cancelled = await changeOrder(store, buyer, order.id, 'DELETE');
  assert.equal(cancelled.status, 200);
  await cancelled.json();
  const reopened = await changeOrder(store, buyer, order.id, 'PROCESS');
  assert.equal(reopened.status, 409);
  await reopened.json();
  assert.equal(await stockOf(store, camera.id), 4);
  assert.equal(await pointsOf(store, buyer), 0);
});

test('the admin API applies the same order rules and credits the buyer who placed the order', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 4 });
  const order = await placeOrder(store, buyer, [camera]);

  const confirmed = await changeOrder(store, admin, order.id, 'PROCESS', true);
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).order.status, 'PROCESS');
  assert.equal(await pointsOf(store, buyer), 1);
  assert.equal(await pointsOf(store, admin), 0);

  const repeated = await changeOrder(store, admin, order.id, 'PROCESS', true);
  assert.equal(repeated.status, 200);
  await repeated.json();
  assert.equal(await pointsOf(store, buyer), 1);

  const cancelled = await changeOrder(store, admin, order.id, 'DELETE', true);
  assert.equal(cancelled.status, 409);
  await cancelled.json();
  assert.equal(await stockOf(store, camera.id), 3);
});

test('the native admin forms confirm, cancel and complete orders with the same one-time effects', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 6 });
  const statusPath = (order) => `/admin/orders/${order.id}/status`;

  const confirmedOrder = await placeOrder(store, buyer, [camera]);
  const form = await openAdminPage(store, admin, '/admin/orders');
  const confirm = await submitAdminForm(store, statusPath(confirmedOrder), form, { status: 'PROCESS' });
  assert.equal(confirm.status, 303);
  assert.equal(confirm.headers.get('Location'), '/admin/orders?saved=1');
  await confirm.text();
  assert.equal(await pointsOf(store, buyer), 1);

  const repeatedConfirm = await submitAdminForm(store, statusPath(confirmedOrder), form, { status: 'PROCESS' });
  assert.equal(repeatedConfirm.status, 303);
  await repeatedConfirm.text();
  assert.equal(await pointsOf(store, buyer), 1);

  const lateCancel = await submitAdminForm(store, statusPath(confirmedOrder), form, { status: 'DELETE' });
  assert.equal(lateCancel.status, 409);
  assert.match(await lateCancel.text(), /cannot move to the requested status/);
  assert.equal(await stockOf(store, camera.id), 5);

  const complete = await submitAdminForm(store, statusPath(confirmedOrder), form, { status: 'FINISH' });
  assert.equal(complete.status, 303);
  await complete.text();
  assert.equal((await readOrder(store, buyer, confirmedOrder.id)).status, 'FINISH');

  const cancelledOrder = await placeOrder(store, buyer, [camera], 2);
  assert.equal(await stockOf(store, camera.id), 3);
  for (const attempt of [1, 2]) {
    const cancel = await submitAdminForm(store, statusPath(cancelledOrder), form, { status: 'DELETE' });
    assert.equal(cancel.status, 303, `cancellation ${attempt}`);
    await cancel.text();
    assert.equal(await stockOf(store, camera.id), 5);
  }
  assert.equal(await pointsOf(store, buyer), 1);
});

test('a native admin form and a buyer acting at the same moment restock once and agree on the outcome', async (t) => {
  const store = await startTestStore(t);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();
  const camera = await store.createProduct(admin, { stock: 8 });
  const form = await openAdminPage(store, admin, '/admin/orders');

  const bothCancel = await placeOrder(store, buyer, [camera], 2);
  assert.equal(await stockOf(store, camera.id), 6);
  const cancellations = await Promise.all([
    submitAdminForm(store, `/admin/orders/${bothCancel.id}/status`, form, { status: 'DELETE' }),
    changeOrder(store, buyer, bothCancel.id, 'DELETE'),
    submitAdminForm(store, `/admin/orders/${bothCancel.id}/status`, form, { status: 'DELETE' }),
  ]);
  assert.deepEqual(cancellations.map(({ status }) => status), [303, 200, 303]);
  await Promise.all(cancellations.map((response) => response.text()));
  assert.equal(await stockOf(store, camera.id), 8);

  let stock = 8;
  let points = 0;
  for (let round = 1; round <= 4; round += 1) {
    const order = await placeOrder(store, buyer, [camera]);
    stock -= 1;
    const [confirm, cancel] = await Promise.all([
      submitAdminForm(store, `/admin/orders/${order.id}/status`, form, { status: 'PROCESS' }),
      changeOrder(store, buyer, order.id, 'DELETE'),
    ]);
    await Promise.all([confirm.text(), cancel.text()]);
    const settled = await readOrder(store, buyer, order.id);
    if (settled.status === 'PROCESS') {
      assert.equal(confirm.status, 303);
      assert.equal(cancel.status, 409);
      points += 1;
    } else {
      assert.equal(settled.status, 'DELETE');
      assert.equal(confirm.status, 409);
      assert.equal(cancel.status, 200);
      stock += 1;
    }
    assert.equal(await stockOf(store, camera.id), stock, `stock after round ${round}`);
    assert.equal(await pointsOf(store, buyer), points, `points after round ${round}`);
  }
});

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { startTestStore } from './helpers/http-store.mjs';

test('contact messages appear as escaped, complete text for admins only', async (context) => {
  const store = await startTestStore(context);
  const admin = await store.openAdmin();
  const buyer = await store.openBuyer();

  const snapshotPath = process.env.ZENMART_DATA_FILE;
  const legacySnapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
  delete legacySnapshot.inquiries;
  await writeFile(snapshotPath, JSON.stringify(legacySnapshot));

  const empty = await store.request('/admin/contact', { cookie: admin });
  assert.equal(empty.status, 200);
  assert.match(await empty.text(), /No contact messages yet\./);

  const submission = await store.request('/api/contact', {
    method: 'POST',
    json: {
      name: 'QA Buyer & Team',
      email: 'contact@example.test',
      subject: 'Delivery <details>',
      message: 'First line\nSecond line with <strong>plain text</strong> & more.',
    },
  });
  assert.equal(submission.status, 201);
  assert.ok((await submission.json()).inquiry.id);

  const messageList = await store.request('/admin/contact', { cookie: admin });
  assert.equal(messageList.status, 200);
  assert.equal(messageList.headers.get('cache-control'), 'no-store');
  const page = await messageList.text();
  assert.match(page, /<a href="\/admin\/contact" aria-current="page">Contact<\/a>/);
  assert.match(page, /<h1>Contact messages<\/h1>/);
  assert.match(page, /<h2>Delivery &lt;details&gt;<\/h2>/);
  assert.match(page, /QA Buyer &amp; Team.*contact@example\.test/);
  assert.ok(page.includes('First line\nSecond line with &lt;strong&gt;plain text&lt;/strong&gt; &amp; more.'));
  assert.doesNotMatch(page, /<strong>plain text<\/strong>/);

  const guestList = await store.request('/admin/contact');
  assert.equal(guestList.status, 303);
  assert.equal(guestList.headers.get('location'), '/admin/login');
  assert.doesNotMatch(await guestList.text(), /First line/);

  const buyerList = await store.request('/admin/contact', { cookie: buyer });
  assert.equal(buyerList.status, 403);
  assert.doesNotMatch(await buyerList.text(), /First line/);
});

test('the contact inbox shows newest messages first with older messages on the next page', async (context) => {
  const store = await startTestStore(context);
  const admin = await store.openAdmin();

  for (let index = 1; index <= 13; index += 1) {
    const subject = `Inbox message ${String(index).padStart(2, '0')}`;
    const response = await store.request('/api/contact', {
      method: 'POST',
      json: { name: 'QA Customer', email: 'messages@example.test', subject, message: 'Message text for pagination.' },
    });
    assert.equal(response.status, 201);
    await response.json();
  }

  const newest = await store.request('/admin/contact', { cookie: admin });
  assert.equal(newest.status, 200);
  const newestPage = await newest.text();
  assert.deepEqual(Array.from(newestPage.matchAll(/<h2>(Inbox message \d{2})<\/h2>/g), (match) => match[1]),
    Array.from({ length: 12 }, (_, index) => `Inbox message ${String(13 - index).padStart(2, '0')}`));
  assert.match(newestPage, /href="\/admin\/contact\?page=2">Next<\/a>/);

  const older = await store.request('/admin/contact?page=2', { cookie: admin });
  assert.equal(older.status, 200);
  const olderPage = await older.text();
  assert.match(olderPage, /<h2>Inbox message 01<\/h2>/);
  assert.doesNotMatch(olderPage, /<h2>Inbox message 02<\/h2>/);
  assert.match(olderPage, /href="\/admin\/contact">Previous<\/a>/);
});

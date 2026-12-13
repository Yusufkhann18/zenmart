import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalMongoError, ensureLocalMongo, localMongoAddress } from '../lib/local-mongo.mjs';

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('only a MongoDB on this computer is ever started', () => {
  assert.deepEqual(localMongoAddress('mongodb://app:secret@127.0.0.1:27018/zenmart?authSource=admin'), { host: '127.0.0.1', port: 27018 });
  assert.deepEqual(localMongoAddress('mongodb://localhost/zenmart'), { host: '127.0.0.1', port: 27017 });
  assert.deepEqual(localMongoAddress('mongodb://[::1]:27017'), { host: '::1', port: 27017 });
  assert.equal(localMongoAddress('mongodb://db.example.com:27017/zenmart'), null);
  assert.equal(localMongoAddress('mongodb+srv://cluster.example.net/zenmart'), null);
  assert.equal(localMongoAddress('mongodb://localhost:27017,other.example.com:27017/zenmart'), null);
  assert.equal(localMongoAddress('not a url'), null);
  assert.equal(localMongoAddress(''), null);
  assert.equal(localMongoAddress(undefined), null);
});

test('nothing is started when there is no MONGODB_URI or it points at another computer', async () => {
  assert.equal(await ensureLocalMongo({ environment: {} }), 'unset');
  assert.equal(await ensureLocalMongo({ environment: { MONGODB_URI: 'mongodb://db.example.com/zenmart' } }), 'remote');
});

test('a MongoDB that already answers is left alone', async (context) => {
  const server = createServer((socket) => socket.end());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const environment = { MONGODB_URI: `mongodb://127.0.0.1:${server.address().port}/zenmart` };
  assert.equal(await ensureLocalMongo({ environment, root: join(tmpdir(), 'zenmart-no-such-folder') }), 'running');
});

test('with no local MongoDB program to start it says what is missing', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'zenmart-local-mongo-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const port = await freePort();
  await assert.rejects(
    ensureLocalMongo({ environment: { MONGODB_URI: `mongodb://127.0.0.1:${port}/zenmart` }, root }),
    (error) => error instanceof LocalMongoError && /is not running at 127\.0\.0\.1:\d+ and there is no local MongoDB/.test(error.message),
  );
});

test('a stopped local MongoDB is started with the project data folder, authentication on, and waited for', { skip: process.platform === 'win32' }, async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'zenmart-local-mongo-'));
  const port = await freePort();
  const runtime = join(root, '.data', 'mongo-runtime');
  await mkdir(runtime, { recursive: true });
  await mkdir(join(root, '.data', 'mongo-db'));
  // A stand-in for mongod: records how it was started, then listens on the port it was given.
  await writeFile(join(runtime, 'mongod'), `#!${process.execPath}
const { createServer } = require('node:net');
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
writeFileSync(value('--logpath'), JSON.stringify({ pid: process.pid, args }));
createServer((socket) => socket.end()).listen(Number(value('--port')), value('--bind_ip'));
`);
  await chmod(join(runtime, 'mongod'), 0o755);
  context.after(async () => {
    try {
      const { pid } = JSON.parse(await readFile(join(runtime, 'mongod.log'), 'utf8'));
      process.kill(pid);
    } catch {
      // It never started, so there is nothing to stop.
    }
    await rm(root, { recursive: true, force: true });
  });

  const messages = [];
  const outcome = await ensureLocalMongo({
    environment: { MONGODB_URI: `mongodb://app:secret@localhost:${port}/zenmart` }, root, report: (message) => messages.push(message),
  });

  assert.equal(outcome, 'started');
  assert.match(messages.join('\n'), new RegExp(`Starting local MongoDB on 127\\.0\\.0\\.1:${port}`));
  const { args } = JSON.parse(await readFile(join(runtime, 'mongod.log'), 'utf8'));
  assert.deepEqual(args, [
    '--dbpath', join(root, '.data', 'mongo-db'), '--bind_ip', '127.0.0.1', '--port', String(port), '--auth',
    '--logpath', join(runtime, 'mongod.log'), '--logappend',
  ]);
  // A second call finds it running and starts nothing new.
  assert.equal(await ensureLocalMongo({ environment: { MONGODB_URI: `mongodb://127.0.0.1:${port}/zenmart` }, root }), 'running');
});

test('a local MongoDB that stops straight away is reported with the end of its log', { skip: process.platform === 'win32' }, async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'zenmart-local-mongo-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const runtime = join(root, '.data', 'mongo-runtime');
  await mkdir(runtime, { recursive: true });
  await mkdir(join(root, '.data', 'mongo-db'));
  await writeFile(join(runtime, 'mongod'), `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
writeFileSync(args[args.indexOf('--logpath') + 1], 'Unable to lock the data folder\\n');
process.exit(14);
`);
  await chmod(join(runtime, 'mongod'), 0o755);

  await assert.rejects(
    ensureLocalMongo({ environment: { MONGODB_URI: `mongodb://127.0.0.1:${await freePort()}/zenmart` }, root, waitMs: 5000 }),
    (error) => error instanceof LocalMongoError && /exited with code 14/.test(error.message) && /Unable to lock the data folder/.test(error.message),
  );
});

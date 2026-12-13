import { spawn } from 'node:child_process';
import { access, mkdir, readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Starts the MongoDB that was installed inside the project folder (.data/mongo-runtime) for local development,
// when MONGODB_URI points at this computer and nothing is listening yet. It never touches a remote database.

export class LocalMongoError extends Error {}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

// The local address MONGODB_URI points at, or null when it is unset, remote, or not a single host.
export function localMongoAddress(uri) {
  if (!uri?.trim()) return null;
  let url;
  try {
    url = new URL(uri.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'mongodb:' || !LOCAL_HOSTS.has(url.hostname)) return null;
  const host = url.hostname === 'localhost' ? '127.0.0.1' : url.hostname.replace(/^\[|\]$/g, '');
  return { host, port: Number(url.port || 27017) };
}

function listening({ host, port }, timeout = 1000) {
  return new Promise((done) => {
    const socket = connect({ host, port, timeout });
    socket.once('connect', () => { socket.destroy(); done(true); });
    socket.once('timeout', () => { socket.destroy(); done(false); });
    socket.once('error', () => done(false));
  });
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function logTail(path) {
  try {
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    return lines.slice(-5).join('\n');
  } catch {
    return '';
  }
}

// Returns 'running' when MongoDB already answers, 'started' when it was started here, 'remote' when
// MONGODB_URI is not a local address (nothing to do), and 'unset' when there is no MONGODB_URI.
export async function ensureLocalMongo({
  environment = process.env, root = process.cwd(), platform = process.platform, waitMs = 30_000, report = () => {},
} = {}) {
  const uri = environment.MONGODB_URI?.trim();
  if (!uri) return 'unset';
  const address = localMongoAddress(uri);
  if (!address) return 'remote';
  if (await listening(address)) return 'running';

  const runtime = resolve(root, '.data', 'mongo-runtime');
  const program = resolve(runtime, platform === 'win32' ? 'mongod.exe' : 'mongod');
  const data = resolve(root, '.data', 'mongo-db');
  if (!(await exists(program)) || !(await exists(data))) {
    throw new LocalMongoError(`MongoDB is not running at ${address.host}:${address.port} and there is no local MongoDB `
      + `in ${resolve(root, '.data')} to start. Start your MongoDB, then try again.`);
  }

  const logPath = resolve(runtime, 'mongod.log');
  report(`Starting local MongoDB on ${address.host}:${address.port} ...`);
  await mkdir(runtime, { recursive: true });
  let exitCode = null;
  // mongod writes its own log (--logpath); giving it no other output file avoids two writers on one file.
  const child = spawn(program, [
    '--dbpath', data, '--bind_ip', address.host, '--port', String(address.port), '--auth',
    '--logpath', logPath, '--logappend',
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.once('exit', (code) => { exitCode = code ?? -1; });
  child.once('error', () => { exitCode = -1; });
  child.unref();

  for (let waited = 0; waited < waitMs; waited += 500) {
    if (await listening(address)) return 'started';
    if (exitCode !== null) break;
    await sleep(500);
  }
  const tail = await logTail(logPath);
  throw new LocalMongoError(`MongoDB did not start${exitCode === null ? ' within the time allowed' : ` (it exited with code ${exitCode})`}.`
    + (tail ? ` The last lines of ${logPath}:\n${tail}` : ''));
}

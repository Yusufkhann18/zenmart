import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { handleAdmin } from './lib/admin.mjs';
import { handleApi } from './lib/api.mjs';
import { productionProblems } from './lib/config.mjs';
import { loadDotEnv, projectRoot as root } from './lib/env.mjs';
import { logError, logWarning } from './lib/log.mjs';
import { closeStore, countSellableDemoProducts, hasAdministrator, initializeStore } from './lib/store.mjs';

const isDevelopment = process.argv.includes('--dev');
const distribution = resolve(root, 'dist');
loadDotEnv();

let storage;
try {
  storage = await initializeStore();
} catch {
  console.error(process.env.MONGODB_URI
    ? 'Zenmart could not open MongoDB. Check MONGODB_URI, MONGODB_DB and access to the database.'
    : 'Zenmart could not open its local data file.');
  process.exit(1);
}

// A public shop refuses to start with settings that would leak sessions, share one limit across all visitors,
// or leave the administrator account without a strong password.
const { errors, warnings } = productionProblems({
  storage, hasAdministrator: await hasAdministrator(), demoProducts: await countSellableDemoProducts(),
});
for (const warning of warnings) logWarning('configuration', { message: warning });
if (errors.length) {
  for (const message of errors) logError('configuration', new Error(message));
  await closeStore();
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  // Let the platform restart the process, with the cause in the log.
  process.on('uncaughtException', (error) => {
    logError('uncaught-exception', error);
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    logError('unhandled-rejection', reason);
    process.exit(1);
  });
}

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.svg', 'image/svg+xml'], ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'], ['.woff2', 'font/woff2'], ['.ttf', 'font/ttf'],
]);

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url);
      return;
    }
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      await handleAdmin(request, response, url);
      return;
    }
    if (vite) {
      vite.middlewares(request, response, () => sendStatus(response, 404, 'Page not found'));
      return;
    }
    await serveProduction(request, response, url);
  } catch (error) {
    if (error instanceof URIError) {
      sendStatus(response, 400, 'Invalid path');
      return;
    }
    logError('request-failed', error, { method: request.method, path: request.url?.split('?')[0] });
    sendStatus(response, 500, 'Something went wrong');
  }
});

const vite = isDevelopment
  ? await (await import('vite')).createServer({ root, server: { middlewareMode: true, ws: { server } } })
  : null;

const host = process.env.HOST || 'localhost';
const port = Number(process.env.PORT || 5173);
server.listen(port, host, () => {
  console.log(`Zenmart is running at http://${host}:${server.address().port}`);
  console.log(storage === 'mongo' ? 'Storage: MongoDB' : 'Storage: local JSON');
});

async function shutdown() {
  await Promise.all([vite?.close(), new Promise((done) => server.close(done))]);
  await closeStore();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    shutdown().catch(() => {
      console.error('Zenmart could not shut down cleanly.');
      process.exitCode = 1;
    });
  });
}

function sendStatus(response, code, message) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(message);
}

async function serveProduction(request, response, url) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    sendStatus(response, 405, 'Method not allowed');
    return;
  }
  const pathname = decodeURIComponent(url.pathname);
  let file = resolve(distribution, '.' + pathname);
  if (file !== distribution && !file.startsWith(distribution + sep)) {
    sendStatus(response, 404, 'Page not found');
    return;
  }
  let info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    if (extname(pathname)) {
      sendStatus(response, 404, 'File not found');
      return;
    }
    file = resolve(distribution, 'index.html');
    info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      sendStatus(response, 503, 'Run npm run build before starting Zenmart.');
      return;
    }
  }
  response.writeHead(200, {
    'Content-Type': mime.get(extname(file)) || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': file.startsWith(resolve(distribution, 'assets') + sep)
      ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(file).on('error', () => response.destroy()).pipe(response);
}

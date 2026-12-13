import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Docker and the Windows launchers cannot run in the test environment. These checks keep the files that cannot be
// run consistent with the code and with each other, so a mistake shows up here and not on the server.
const root = fileURLToPath(new URL('../', import.meta.url));
const text = (path) => readFile(join(root, path), 'utf8');

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (/\.(mjs|js)$/.test(entry.name)) files.push(path);
  }
  return files;
}

test('the Docker image carries everything the server, the backup tools and the drill import', async () => {
  const dockerfile = await text('Dockerfile');
  const copied = [...dockerfile.matchAll(/^COPY (?!--from)(\S+) \.\/(\S*)$/gm)].map(([, source]) => source.replace(/\/$/, ''));
  assert.ok(copied.includes('lib') && copied.includes('shared') && copied.includes('scripts') && copied.includes('server.mjs'), copied.join(' '));
  assert.match(dockerfile, /COPY --from=build \/app\/dist \.\/dist/);

  const ignored = (await text('.dockerignore')).split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  const files = ['server.mjs', ...await sourceFiles('lib'), ...await sourceFiles('scripts')];
  for (const file of files) {
    for (const [, specifier] of (await text(file)).matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+)'/g)) {
      const target = relative(root, resolve(root, dirname(file), specifier));
      const top = target.split(sep)[0];
      assert.ok(copied.includes(top), `${file} imports ${specifier}, but the Dockerfile does not copy ${top}`);
      assert.ok(!ignored.includes(top) && !ignored.includes(`${top}/`), `${top} is needed by ${file} but is in .dockerignore`);
    }
  }
  // Secrets and local data never enter the image.
  for (const secret of ['.env', '.data', 'backups', 'node_modules']) assert.ok(ignored.includes(secret), `${secret} must be in .dockerignore`);
  assert.match(dockerfile, /^USER node$/m);
});

test('the Compose file configures a production shop that passes the start checks, and only Caddy is public', async () => {
  const compose = await text('docker-compose.yml');
  for (const line of ['NODE_ENV: production', 'HOST: 0.0.0.0', 'ZENMART_SECURE_COOKIES: "1"', 'ZENMART_TRUST_PROXY: "1"',
    'MONGODB_DB: zenmart', 'ZENMART_PRODUCT_UPLOAD_DIR: /data/uploads/products']) {
    assert.ok(compose.includes(line), `docker-compose.yml should set ${line}`);
  }
  // Only the proxy publishes ports: the shop and MongoDB are reachable inside the Compose network only.
  const [beforeCaddy, afterCaddy] = compose.split(/^ {2}caddy:$/m);
  assert.ok(afterCaddy, 'a caddy service is expected');
  assert.doesNotMatch(beforeCaddy, /^\s+ports:/m);
  assert.match(afterCaddy, /"80:80"/);
  assert.match(afterCaddy, /"443:443"/);
  // Product images and backups survive a restart or an update.
  assert.match(compose, /uploads:\/data\/uploads/);
  assert.match(compose, /backups:\/data\/backups/);
  assert.match(compose, /mongo-data:\/data\/db/);

  // Every setting the Compose file reads from .env is explained in the example.
  const example = await text('deploy/production.env.example');
  const variables = new Set([...compose.matchAll(/\$\{([A-Z_]+)[:}]/g)].map(([, name]) => name));
  assert.ok(variables.size >= 6);
  for (const name of variables) assert.match(example, new RegExp(`^${name}=`, 'm'), `${name} is missing from production.env.example`);
  assert.doesNotMatch(example, /^[A-Z_]*PASSWORD=\S/m, 'the example must not contain a real password');
});

test('the MongoDB setup script, the Caddy proxy and the backup script match the Compose file', async () => {
  const init = await text('deploy/mongo-init.js');
  assert.match(init, /readWrite/);
  assert.match(init, /getSiblingDB\('zenmart'\)/);
  assert.match(init, /MONGO_APP_PASSWORD/);

  const caddy = await text('deploy/Caddyfile');
  assert.match(caddy, /^\{\$ZENMART_DOMAIN\} \{/m);
  assert.match(caddy, /reverse_proxy app:5173/);
  assert.match(caddy, /max_size 30MB/);
  assert.match(caddy, /Strict-Transport-Security/);

  const backup = await text('deploy/backup.sh');
  assert.match(backup, /^#!\/bin\/sh/);
  assert.match(backup, /^set -eu$/m);
  assert.match(backup, /npm run --silent backup -- --out \/data\/backups/);
  assert.match(backup, /backup:verify/);
});

test('the Windows launchers are plain ASCII with Windows line endings and call scripts that exist', async () => {
  const scripts = JSON.parse(await text('package.json')).scripts;
  for (const launcher of ['restore-drill.cmd', 'start-dev.cmd']) {
    const bytes = await readFile(join(root, launcher));
    assert.ok(bytes.every((byte) => byte < 128), `${launcher} must be ASCII only`);
    const content = bytes.toString('ascii');
    assert.ok(!/(?<!\r)\n/.test(content), `${launcher} must use Windows line endings`);
    assert.match(content, /^@echo off/);
    assert.match(content, /cd \/d "%~dp0"/);
    assert.match(content, /^node scripts\\local-mongo\.mjs start$/m);
    await readFile(join(root, 'scripts', 'local-mongo.mjs'));
    for (const [, script] of content.matchAll(/npm run (\S+)/g)) assert.ok(scripts[script], `package.json has no script "${script}"`);
  }
  assert.match(await text('restore-drill.cmd'), /npm run drill/);
  assert.match(await text('start-dev.cmd'), /npm run dev/);
  assert.equal(scripts.drill, 'node scripts/drill.mjs');

  // Git must not turn the launchers' Windows line endings, or the deploy files' Unix ones, into the other kind.
  const attributes = await text('.gitattributes');
  assert.match(attributes, /^\*\.cmd text eol=crlf$/m);
  assert.match(attributes, /^\*\.sh text eol=lf$/m);
  assert.match(attributes, /^Dockerfile text eol=lf$/m);
});

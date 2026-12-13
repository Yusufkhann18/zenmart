// Usage: npm run admin:password -- --email <administrator email>
// Sets a new password for an administrator that already exists and signs that account out everywhere.
// The new password is asked for twice, hidden. Scripts can set ZENMART_NEW_ADMIN_PASSWORD instead.
import { loadDotEnv } from '../lib/env.mjs';
import { mongoDatabaseName } from '../lib/persistence.mjs';
import { ADMIN_PASSWORD_MIN_LENGTH, StoreError, closeStore, setAdministratorPassword } from '../lib/store.mjs';

loadDotEnv();

const usage = 'Usage: npm run admin:password -- --email <administrator email>';

function askHidden(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    return Promise.reject(new Error('There is no terminal to type the password in. Run this command in a terminal, '
      + 'or set ZENMART_NEW_ADMIN_PASSWORD for this one command.'));
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (action, result) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      action(result);
    };
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === '\r' || character === '\n') return finish(resolve, value);
        if (character === '\u0003') return finish(reject, new Error('Cancelled.'));
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else if (character >= ' ') value += character;
      }
    };
    // Raw mode first, so nothing typed or pasted can be echoed before the prompt appears.
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
    stdout.write(question);
  });
}

async function newPassword() {
  const fromEnvironment = process.env.ZENMART_NEW_ADMIN_PASSWORD;
  if (fromEnvironment) return fromEnvironment;
  const first = await askHidden(`New password (at least ${ADMIN_PASSWORD_MIN_LENGTH} characters): `);
  if (first !== await askHidden('Type it again: ')) throw new Error('The two passwords are not the same. Nothing was changed.');
  return first;
}

async function main() {
  const args = process.argv.slice(2);
  const emailIndex = args.indexOf('--email');
  const email = emailIndex >= 0 ? args[emailIndex + 1] : undefined;
  if (!email || args.length !== 2) {
    console.error(usage);
    return 2;
  }
  const where = process.env.MONGODB_URI?.trim() ? `MongoDB database "${mongoDatabaseName()}"` : 'the local data file';
  console.log(`Changing the password of ${email} in ${where}.`);
  const password = await newPassword();
  await setAdministratorPassword(email, password);
  console.log('Done. The administrator has to sign in again with the new password.');
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof StoreError ? `Error: ${error.message}` : error instanceof Error ? `Error: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeStore().catch(() => {});
}

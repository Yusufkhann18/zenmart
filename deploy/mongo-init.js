// MongoDB runs this once, the first time its data volume is empty. It creates the user the shop signs in with:
// that user can read and write the "zenmart" database and nothing else. The root user is only for repairs.
const user = process.env.MONGO_APP_USER || 'zenmart';
const password = process.env.MONGO_APP_PASSWORD;
if (!password) {
  throw new Error('MONGO_APP_PASSWORD is not set.');
}
db = db.getSiblingDB('zenmart');
db.createUser({ user, pwd: password, roles: [{ role: 'readWrite', db: 'zenmart' }] });

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Checks the settings a public shop must not start without. Errors stop the server;
// warnings are logged. Nothing is checked unless NODE_ENV=production.
export function productionProblems({ env = process.env, storage, hasAdministrator, demoProducts = 0 }) {
  const errors = [];
  const warnings = [];
  if (env.NODE_ENV !== 'production') return { errors, warnings };

  if (env.ZENMART_SECURE_COOKIES !== '1') {
    errors.push('Set ZENMART_SECURE_COOKIES=1 so sign-in cookies are only sent over HTTPS.');
  }
  const proxies = env.ZENMART_TRUST_PROXY?.trim();
  if (!proxies || !/^\d+$/.test(proxies) || Number(proxies) > 10) {
    errors.push('Set ZENMART_TRUST_PROXY to the number of reverse proxies in front of Zenmart '
      + '(0 for none, usually 1). Without it every visitor looks like the same client to the request limits.');
  }
  if (!hasAdministrator) {
    if (!emailPattern.test(env.ZENMART_ADMIN_EMAIL?.trim() ?? '')) {
      errors.push('Set ZENMART_ADMIN_EMAIL to the production administrator email address.');
    }
    if ((env.ZENMART_ADMIN_PASSWORD?.length ?? 0) < 12) {
      errors.push('Set ZENMART_ADMIN_PASSWORD to a new, unique password of at least 12 characters.');
    }
  } else if (env.ZENMART_ADMIN_PASSWORD) {
    warnings.push('The administrator already exists, so ZENMART_ADMIN_PASSWORD is no longer used. Remove it from the environment.');
  }

  if (storage !== 'mongo') {
    warnings.push('Zenmart is saving to a local data file. Use MongoDB (MONGODB_URI) or a persistent disk, and back it up.');
  }
  if (!env.ZENMART_PRODUCT_UPLOAD_DIR?.trim()) {
    warnings.push('Product images are saved in the default folder. Set ZENMART_PRODUCT_UPLOAD_DIR to a persistent disk and include it in backups.');
  }
  if (env.ZENMART_RATE_LIMIT?.trim().toLowerCase() === 'off') {
    warnings.push('Request limits are switched off (ZENMART_RATE_LIMIT=off).');
  }
  if (demoProducts > 0) {
    warnings.push(`${demoProducts} demo product${demoProducts === 1 ? ' is' : 's are'} on sale in this store. `
      + 'Remove or pause them in the administration area (/admin) before selling.');
  }
  if (env.ZENMART_SEED_DEMO === '1') {
    warnings.push('ZENMART_SEED_DEMO=1 adds the demo products to a new store. Remove it before selling.');
  }
  if (!env.HOST || env.HOST === 'localhost' || env.HOST === '127.0.0.1') {
    warnings.push('Zenmart only listens on localhost. Containers and most hosting platforms need HOST=0.0.0.0.');
  }
  return { errors, warnings };
}

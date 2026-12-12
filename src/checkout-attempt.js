function attemptStorageKey(memberId) {
  return `zenmart.checkout.${memberId}`;
}

export function readCheckoutAttempt(memberId, storage) {
  if (!memberId) return null;
  try {
    const attempt = JSON.parse((storage ?? globalThis.sessionStorage).getItem(attemptStorageKey(memberId)));
    return typeof attempt?.key === 'string' && Array.isArray(attempt.body?.items) ? attempt : null;
  } catch {
    return null;
  }
}

export function beginCheckoutAttempt(memberId, body, storage = globalThis.sessionStorage) {
  const earlier = readCheckoutAttempt(memberId, storage);
  if (earlier) return earlier;
  const key = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const attempt = { key, body };
  // Keep the exact request in this tab before anything is sent to the server.
  storage.setItem(attemptStorageKey(memberId), JSON.stringify(attempt));
  return attempt;
}

export function forgetCheckoutAttempt(memberId, storage) {
  try {
    (storage ?? globalThis.sessionStorage).removeItem(attemptStorageKey(memberId));
  } catch {
    // A retained attempt is safe to replay with the same key.
  }
}

export { money } from '../shared/currency.js';

export async function api(path, options = {}) {
  const { body, headers, ...request } = options;
  const isJson = body !== undefined && !(body instanceof FormData);
  const response = await fetch(path, {
    ...request,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(isJson ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: isJson ? JSON.stringify(body) : body,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    const error = new Error(result?.message ?? result?.error ?? 'The request could not be completed. Please try again.');
    error.status = response.status;
    error.code = result?.code;
    throw error;
  }
  return result;
}


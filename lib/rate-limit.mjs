import { isIPv6 } from 'node:net';
import { logWarning } from './log.mjs';
import { StoreError } from './persistence.mjs';

const MINUTE = 60_000;

// Attempts allowed per rolling window. Sign-in attempts that succeed are given back,
// so only failed guesses use up the budget.
export const RATE_LIMITS = Object.freeze({
  login: { limit: 10, windowMs: 15 * MINUTE }, // per client and email address
  loginClient: { limit: 50, windowMs: 15 * MINUTE }, // per client, whatever the email address
  signup: { limit: 10, windowMs: 60 * MINUTE },
  contact: { limit: 5, windowMs: 60 * MINUTE },
  order: { limit: 20, windowMs: 60 * MINUTE },
});

const MAX_KEYS = 10_000;
const MAX_KEY_LENGTH = 200;
const attempts = new Map();
let lastSweep = 0;

export class RateLimitError extends StoreError {
  constructor(retryAfter) {
    const minutes = Math.max(1, Math.ceil(retryAfter / 60));
    super(429, `Too many attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, 'RATE_LIMITED');
    this.retryAfter = retryAfter;
  }
}

export function rateLimitEnabled() {
  return process.env.ZENMART_RATE_LIMIT?.trim().toLowerCase() !== 'off';
}

// How many reverse proxies sit in front of Zenmart (0 = none). Only then is X-Forwarded-For believed.
export function trustedProxyHops(environment = process.env) {
  const value = environment.ZENMART_TRUST_PROXY?.trim();
  if (!value || !/^\d+$/.test(value)) return 0;
  return Math.min(Number(value), 10);
}

function expandIPv6(address) {
  let text = address.toLowerCase();
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail, ...rest] = text.split('::');
  if (rest.length) return null;
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : 8 - first.length - last.length;
  const groups = [...first, ...Array(Math.max(missing, 0)).fill('0'), ...last];
  return groups.length === 8 ? groups : null;
}

// IPv6 users each get a whole /64, so one visitor cannot dodge the limits by rotating addresses.
function normalizeAddress(value) {
  const address = String(value ?? '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return mapped[1];
  if (isIPv6(address)) {
    const groups = expandIPv6(address);
    if (groups) return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
  }
  return address.slice(0, 64) || 'unknown';
}

export function clientAddress(request) {
  let address = request.socket?.remoteAddress;
  const hops = trustedProxyHops();
  if (hops > 0) {
    const forwarded = String(request.headers?.['x-forwarded-for'] ?? '')
      .split(',').map((part) => part.trim()).filter(Boolean);
    // Each proxy appends the address it received the request from, so count from the end.
    if (forwarded.length >= hops) address = forwarded[forwarded.length - hops];
  }
  return normalizeAddress(address);
}

export function normalizedEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function sweep(now) {
  if (attempts.size <= MAX_KEYS) return;
  if (now - lastSweep > 1000) {
    lastSweep = now;
    for (const [id, entry] of attempts) {
      const { windowMs } = RATE_LIMITS[id.slice(0, id.indexOf('\n'))];
      if (!entry.times.length || entry.times[entry.times.length - 1] <= now - windowMs) attempts.delete(id);
    }
  }
  while (attempts.size > MAX_KEYS) attempts.delete(attempts.keys().next().value);
}

// Counts one attempt in each named bucket, e.g. consume(request, ['login', email], ['loginClient']).
// Throws RateLimitError when any bucket is full (nothing is counted then). The result's refund()
// gives the attempts back, which sign-in uses after a success.
export function consume(request, ...buckets) {
  if (!rateLimitEnabled()) return { refund() {} };
  const now = Date.now();
  const client = clientAddress(request);
  const entries = buckets.map(([rule, detail = '']) => {
    const { limit, windowMs } = RATE_LIMITS[rule];
    const id = `${rule}\n${client}\n${String(detail).slice(0, MAX_KEY_LENGTH)}`;
    const entry = attempts.get(id) ?? { times: [], warned: false };
    entry.times = entry.times.filter((time) => time > now - windowMs);
    return { id, entry, limit, windowMs, rule };
  });

  const full = entries.filter(({ entry, limit }) => entry.times.length >= limit);
  if (full.length) {
    for (const { id, entry, rule } of full) {
      if (!entry.warned) {
        entry.warned = true;
        attempts.set(id, entry);
        logWarning('rate-limited', { rule, client });
      }
    }
    const retryAfter = Math.max(...full.map(({ entry, windowMs }) => Math.ceil((entry.times[0] + windowMs - now) / 1000)));
    throw new RateLimitError(Math.max(retryAfter, 1));
  }

  for (const { id, entry } of entries) {
    entry.times.push(now);
    entry.warned = false;
    attempts.set(id, entry);
  }
  sweep(now);
  return {
    refund() {
      for (const { entry } of entries) {
        const index = entry.times.indexOf(now);
        if (index !== -1) entry.times.splice(index, 1);
      }
    },
  };
}

// For tests and diagnostics: how many client/bucket pairs are being remembered.
export function trackedAttempts() {
  return attempts.size;
}

export function resetRateLimits() {
  attempts.clear();
  lastSweep = 0;
}

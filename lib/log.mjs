// In production every event is one JSON line, so a hosting platform can alert on "level":"error".
// Callers pass only non-secret details (method, path, client address) - never bodies, cookies or passwords.
function line(level, event, details) {
  return JSON.stringify({ level, event, time: new Date().toISOString(), ...details });
}

function inProduction() {
  return process.env.NODE_ENV === 'production';
}

export function logError(event, error, details = {}) {
  if (!inProduction()) {
    console.error(`Zenmart ${event}:`, error);
    return;
  }
  const failure = error instanceof Error ? error : new Error(String(error));
  console.error(line('error', event, { ...details, message: failure.message, stack: failure.stack }));
}

export function logWarning(event, details = {}) {
  console.warn(inProduction() ? line('warn', event, details) : `Zenmart ${event}: ${JSON.stringify(details)}`);
}

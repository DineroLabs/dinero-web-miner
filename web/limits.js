// A session runs once. Moving between tabs never adds time to it.
export const BACKGROUND_MINUTES = Object.freeze([5, 15, 30, 60]);
export const FOREGROUND_MINUTES = 1;

export function durationMs(minutes) {
  if (minutes !== FOREGROUND_MINUTES && !BACKGROUND_MINUTES.includes(minutes)) {
    throw new RangeError('Unsupported session length');
  }
  return minutes * 60_000;
}

// Use a wall deadline to include sleep and a monotonic deadline to protect
// against clock changes. Use the time origin to compare page and worker time.
function monotonic() {
  return performance.timeOrigin + performance.now();
}

export function startLimit(minutes, wall = Date.now(), mono = monotonic()) {
  const duration = durationMs(minutes);
  return Object.freeze({ minutes, until: wall + duration, end: mono + duration });
}

export function workerLimit(requested, wall = Date.now(), mono = monotonic()) {
  const { minutes, until, end } = requested;
  if (!Number.isFinite(until) || !Number.isFinite(end)) throw new RangeError('Invalid deadline');
  const maximum = startLimit(minutes, wall, mono);
  return Object.freeze({ minutes, until: Math.min(until, maximum.until), end: Math.min(end, maximum.end) });
}

export function remainingMs(limit, wall = Date.now(), mono = monotonic()) {
  return Math.max(0, Math.min(limit.until - wall, limit.end - mono));
}

export function countdown(ms) {
  const seconds = Math.ceil(ms / 1000);
  const pad = n => String(n).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}

export function requiresFocus(limit) {
  return limit.minutes === FOREGROUND_MINUTES;
}

// Preserve the original foreground handshake. Only these named background
// sessions can request a longer connection to the same fixed loopback pool.
export function protocolFor(minutes) {
  durationMs(minutes);
  return minutes === FOREGROUND_MINUTES ? undefined : 'dinero-background-' + minutes + 'm';
}

export function protocolMinutes(protocol) {
  if (protocol === undefined) return FOREGROUND_MINUTES;
  return BACKGROUND_MINUTES.find(minutes => protocolFor(minutes) === protocol);
}

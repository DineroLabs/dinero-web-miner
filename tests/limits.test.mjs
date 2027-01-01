import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desktop } from '../web/defaults.js';
import { BACKGROUND_MINUTES, countdown, durationMs, protocolFor, protocolMinutes,
  remainingMs, requiresFocus, startLimit, workerLimit } from '../web/limits.js';

test('background sessions are offered only to recognizable desktop browsers', () => {
  for (const userAgent of ['Macintosh', 'X11', 'Windows NT 10.0', 'Linux x86_64', 'CrOS']) {
    assert.equal(desktop({ userAgent }), true);
  }
  for (const device of [
    {}, { userAgent: 'Unknown' }, { userAgent: 'Linux Android' }, { userAgent: 'iPhone' },
    { userAgent: 'Macintosh Mobile' }, { userAgent: 'Macintosh', maxTouchPoints: 5 },
    { userAgent: 'Linux', userAgentData: { mobile: true } },
  ]) assert.equal(desktop(device), false);
});

test('foreground is the short default and background durations use an explicit protocol', () => {
  assert.equal(protocolMinutes(undefined), 1);
  assert.equal(protocolFor(1), undefined);
  assert.equal(durationMs(1), 60_000);
  assert.equal(requiresFocus(startLimit(1)), true);
  assert.deepEqual(BACKGROUND_MINUTES, [5, 15, 30, 60]);
  for (const minutes of BACKGROUND_MINUTES) {
    assert.equal(requiresFocus(startLimit(minutes)), false);
    assert.equal(protocolMinutes(protocolFor(minutes)), minutes);
    assert.equal(durationMs(minutes), minutes * 60_000);
  }
  for (const invalid of [0, -1, 2, 60.5, 61, '60', undefined, Infinity, NaN]) {
    assert.throws(() => startLimit(invalid), RangeError);
    assert.throws(() => protocolFor(invalid), RangeError);
  }
});

test('one fixed hour includes time already spent in the foreground and starting workers', () => {
  const limit = startLimit(60, 100, 500);
  const worker = workerLimit(limit, 30_100, 30_500);
  assert.ok(Object.isFrozen(limit) && Object.isFrozen(worker));
  assert.deepEqual(worker, limit);
  for (const [elapsed, clock] of [
    [0, '1:00:00'], [1000, '59:59'], [1_800_000, '30:00'], [3_599_999, '00:01'],
    [3_600_000, '00:00'], [3_900_000, '00:00'],
  ]) {
    const left = remainingMs(worker, 100 + elapsed, 500 + elapsed);
    assert.equal(left, Math.max(0, 3_600_000 - elapsed));
    assert.equal(countdown(left), clock);
  }
});

test('sleep and winding back the system clock cannot renew an expired session', () => {
  const limit = startLimit(5, 100, 500);
  assert.equal(remainingMs(limit, 300_100, 550), 0);
  assert.equal(remainingMs(limit, 0, 300_500), 0);
  assert.equal(remainingMs(workerLimit(limit, 301_000, 301_000), 301_000, 301_000), 0);
});

test('workers reject malformed deadlines and clamp excessively long ones', () => {
  const forged = { minutes: 60, until: 5_000_000, end: 5_000_000 };
  assert.deepEqual(workerLimit(forged, 1, 2), startLimit(60, 1, 2));
  for (const fields of [{ end: NaN }, { until: Infinity }, { minutes: 120 }]) {
    assert.throws(() => workerLimit({ ...forged, ...fields }), RangeError);
  }
});

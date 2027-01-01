import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultWorkers } from '../web/defaults.js';

test('desktops with at least four reported logical CPUs start with two threads', () => {
  for (const hardwareConcurrency of [4, 6, 10, 16]) {
    assert.equal(defaultWorkers({ hardwareConcurrency }), 2);
  }
});

test('handhelds, smaller CPUs and unknown capacity default to one thread', () => {
  for (const d of [
    {}, { hardwareConcurrency: 2 }, { hardwareConcurrency: 3 },
    { hardwareConcurrency: 8, userAgentData: { mobile: true } },
    { hardwareConcurrency: 8, userAgent: 'iPhone' },
    { hardwareConcurrency: 8, userAgent: 'Android' },
    { hardwareConcurrency: 8, userAgent: 'Macintosh', maxTouchPoints: 5 },
  ]) assert.equal(defaultWorkers(d), 1);
});

// This worker gets only a regtest job. It has no wallet or network session.
import { remainingMs, requiresFocus, workerLimit } from './limits.js';
import init, { WorkerJob } from './pkg/dinero_web_miner.js';

let lease = 0;
let limit;
function renew() {
  // Background timers can be throttled. Fresh authenticated jobs also
  // confirm the page is attached. Neither event moves the session deadline.
  lease = performance.now() + (requiresFocus(limit) ? 2000 : 12_000);
}
let index, count, duty;
let job, serial;
let reported = 0;
let lastReport = 0;
let done = false;
let loaded = false;
let queued;

function finish() {
  if (done) return;
  done = true;
  postMessage({ type: 'end' });
  close();
}
function live() {
  if (!remainingMs(limit) || performance.now() >= lease) finish();
  return !done;
}
function report(nonce) {
  if (!job || done) return;
  const attempts = job.attempts();
  postMessage({ type: 'work', serial, nonce, delta: attempts - reported });
  reported = attempts;
  lastReport = performance.now();
}
function replace(task) {
  if (job) {
    report();
    job.free();
    job = null;
  }
  if (!task || !task.assignment.length) return;
  serial = task.serial;
  reported = 0;
  job = new WorkerJob(task.assignment, index, count);
}

function tick() {
  if (!live()) return;
  let delay = 25;
  try {
    if (job) {
      const start = performance.now();
      do {
        const nonce = job.step();
        if (nonce !== undefined) {
          report(nonce);
          job.free();
          job = null;
          break;
        }
      } while (performance.now() - start < 6 && live());
      delay = Math.ceil((performance.now() - start) * (1 / duty - 1));
    }
    if (!done && performance.now() - lastReport >= 250) report();
    if (!done) setTimeout(tick, delay);
  } catch { finish(); }
}

onmessage = ({ data }) => {
  if (done) return;
  if (data.type === 'pulse' || data.type === 'task') {
    if (!limit || !live()) return;
    renew();
    if (data.type === 'task') {
      if (!loaded) queued = data;
      else replace(data);
    }
    return;
  }
  if (data.type !== 'start' || limit) return;
  if (location.hostname !== '127.0.0.1' || ![0.25, 0.5].includes(data.duty) ||
    ![1,2].includes(data.count) || !Number.isInteger(data.index) ||
    data.index < 0 || data.index >= data.count) return finish();
  ({ index, count, duty } = data);
  try { limit = workerLimit(data.limit); } catch { return finish(); }
  renew();
  if (!live()) return;
  init().then(() => {
    if (!live()) return;
    loaded = true;
    replace(queued);
    queued = undefined;
    tick();
  }).catch(finish);
};

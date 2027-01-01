import { defaultWorkers, desktop } from './defaults.js';
import { BACKGROUND_MINUTES, FOREGROUND_MINUTES, countdown, durationMs, remainingMs,
  requiresFocus, startLimit } from './limits.js';
import { openSession } from './session.js';
import init, { address_kind, destination } from './pkg/dinero_web_miner.js';

const el = id => document.getElementById(id);
const address = el('address');
const consent = el('consent');
const toggle = el('toggle');
const sample = el('sample');
let pool;
let active;
let previousAddress;
const threads = el('threads');
const duration = el('duration');
const homeTitle = document.title;
const allowBackground = desktop(navigator);
const lengthLabel = minutes => minutes === 60 ? '1 hour' : minutes + ' min';

if (allowBackground) {
  for (const minutes of BACKGROUND_MINUTES) {
    duration.add(new Option('Background · ' + lengthLabel(minutes), String(minutes)));
  }
  el('session-settings').hidden = false;
}

function selectedMinutes() {
  return allowBackground ? Number(duration.value) : FOREGROUND_MINUTES;
}

function explainSession() {
  const minutes = selectedMinutes();
  const background = minutes !== FOREGROUND_MINUTES;
  el('permission').textContent = background
    ? 'I have permission to mine on this device in the background for up to ' + lengthLabel(minutes) + '.'
    : 'I have permission to mine on this device.';
  el('session-info').textContent = background
    ? 'Time starts when you press Start. Your browser may slow or suspend mining.'
    : 'Choose Background to keep mining when you switch tabs.';
  toggle.textContent = background ? 'Start background mining' : 'Start test mining';
  el('note').textContent = background
    ? 'Keep this tab open. Switch back to stop mining.'
    : 'Leaving this tab stops mining. Restart manually.';
}

duration.addEventListener('change', () => {
  if (active) return;
  consent.checked = false;
  explainSession();
  clearStats();
  validate();
});
threads.value = String(defaultWorkers(navigator));
threads.addEventListener('change', () => {
  consent.checked = false;
  validate();
});
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');

function hint(message, kind = '') {
  el('hint').textContent = message;
  el('hint').dataset.kind = kind;
}
function status(message, state = '') {
  el('status').textContent = message;
  el('status').dataset.state = state;
}

function validate() {
  if (!pool || active) return;
  const value = address.value.trim();
  const kind = value.length <= 90 ? address_kind(value) : '';
  if (!value) hint('Use the disposable address. Never paste recovery words.');
  else if (kind === 'rdin') hint('Valid test address · Local chain only', 'good');
  else if (kind === 'din') hint('Valid Standard address. Use a test address to try mining.', 'bad');
  else if (/^dins1/i.test(value)) hint('Shielded addresses cannot receive pool rewards.', 'bad');
  else hint('Invalid test address. Check the network and checksum.', 'bad');
  consent.disabled = kind !== 'rdin';
  toggle.disabled = kind !== 'rdin' || !consent.checked;
}

function setRate(rate) {
  const scale = rate >= 1e6 ? 1e6 : rate >= 1e3 ? 1e3 : 1;
  el('speed').textContent = (rate / scale).toFixed(scale === 1 ? 0 : 2);
  el('unit').textContent = scale === 1e6 ? 'MH/s' : scale === 1e3 ? 'kH/s' : 'H/s';
}
function draw(values) {
  const top = Math.max(1, ...values);
  const points = values.map((n,i) => [420 - (values.length - 1 - i) * 14, 97 - 91 * n / top]);
  const path = points.length > 1 ? 'M' + points.join(' L') : '';
  el('curve').setAttribute('d', path);
  el('area').setAttribute('d', path ? path + ' L420 98 L' + points[0][0] + ' 98 Z' : '');
  el('empty').hidden = !!path;
}
function clearStats() {
  el('receipt').textContent = 'No block payment observed';
  el('receipt').classList.remove('paid');
  el('accepted').textContent = el('rejected').textContent = '0';
  el('job').textContent = '—';
  el('time').textContent = countdown(durationMs(selectedMinutes()));
  setRate(0);
  draw([]);
  status('Idle');
}

function changed() {
  if (active) return;
  if (/\s/.test(address.value.trim())) address.value = '';
  consent.checked = false;
  if (address.value !== previousAddress) clearStats();
  validate();
}
address.addEventListener('input', changed);
sample.addEventListener('click', () => {
  if (active || !pool) return;
  address.value = pool.sample;
  changed();
});
consent.addEventListener('change', () => {
  if (consent.checked && !active) el('time').textContent = countdown(durationMs(selectedMinutes()));
  validate();
});
el('effort').addEventListener('change', () => {
  consent.checked = false;
  validate();
});

function stop(reason) {
  const run = active;
  if (!run) return;
  el('time').textContent = '00:00';
  active = null;
  clearInterval(run.clock);
  run.session?.close();
  run.observation?.abort();
  status(reason);
  setRate(0);
  el('job').textContent = '—';
  el('effort').disabled = threads.disabled = duration.disabled = address.readOnly = sample.disabled = false;
  consent.checked = false;
  toggle.classList.remove('running');
  duration.value = String(FOREGROUND_MINUTES);
  document.title = homeTitle;
  explainSession();
  el('note').textContent = 'Session ended. Check permission again to restart.';
  validate();
}

async function observe(run) {
  if (run.observation) return;
  const controller = new AbortController();
  run.observation = controller;
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch('/block', { signal: controller.signal });
    if (!response.ok) throw Error();
    const block = await response.json();
    if (active !== run) return;
    if (block.height < run.firstHeight) return;
    const match = block.paid.find(p => p.script === run.script);
    if (match && Number.isSafeInteger(block.height) && /^\d{1,20}$/.test(match.una)) {
      const amount = BigInt(match.una);
      const value = (amount / 100000000n) + '.' + (amount % 100000000n).toString().padStart(8,'0');
      el('receipt').textContent = value.replace(/\.?0+$/, '') + ' test DIN · Block ' + block.height;
      el('receipt').classList.add('paid');
    }
  } catch {
    if (active === run && !el('receipt').classList.contains('paid'))
      el('receipt').textContent = 'Block observer unavailable';
  } finally {
    clearTimeout(timeout);
    run.observation = null;
  }
}

function showTime(run, remaining) {
  const label = countdown(remaining);
  if (label === run.label) return;
  run.label = label;
  el('time').textContent = label;
  document.title = 'Mining · ' + label + ' left · Dinero';
}

function pulse(run) {
  if (active !== run) return;
  const remaining = remainingMs(run.limit);
  if (!remaining) return stop('Complete');
  if (requiresFocus(run.limit) && (document.hidden || !document.hasFocus())) return stop('Paused');
  showTime(run, remaining);
  run.session.pulse();
  if (active !== run) return;
  const now = performance.now();
  if (now - run.at >= 995) {
    run.samples.push({ at: now, count: run.attempts });
    if (run.samples.length > 6) run.samples.shift();
    const earliest = run.samples[0];
    const rate = 1000 * (run.attempts - earliest.count) / (now - earliest.at);
    run.at = now;
    run.rates.push(rate);
    if (run.rates.length > 31) run.rates.shift();
    draw(run.rates);
    setRate(rate);
    if (!document.hidden && run.firstHeight && run.accepted) observe(run);
  }
}

function start() {
  validate();
  if (!pool || active || document.hidden || !document.hasFocus() || window.top !== window.self ||
      toggle.disabled || !consent.checked || address_kind(address.value) !== 'rdin') return;
  const to = address.value.trim().toLowerCase();
  const duty = Number(document.querySelector('input[name=effort]:checked').value);
  const script = hex(destination(to));
  const count = Number(threads.value);
  const limit = startLimit(selectedMinutes());
  const run = active = { script, limit,
    at: performance.now(), attempts: 0, accepted: 0, rates: [0],
    samples: [{ at: performance.now(), count: 0 }] };
  address.value = previousAddress = to;
  clearStats();
  status('Connecting', 'wait');
  showTime(run, remainingMs(limit));
  el('effort').disabled = threads.disabled = duration.disabled = address.readOnly = sample.disabled = consent.disabled = true;
  toggle.classList.add('running');
  toggle.textContent = 'Stop mining';
  el('note').textContent = requiresFocus(limit) ? 'Mining stops when this tab loses focus.'
    : 'Background mining is on. Closing this tab ends the session.';
  run.session = openSession({address:to, duty, count, pin:pool.pin, limit}, data => {
    if (run !== active) return;
    run.attempts = data.attempts;
    run.accepted = data.accepted;
    if (data.ready && !run.firstHeight) run.firstHeight = data.height;
    el('accepted').textContent = data.accepted;
    el('rejected').textContent = data.rejected;
    el('job').textContent = data.height || '—';
    if (data.ready) status('Mining', 'mine');
    else status(data.pending ? 'Submitting' : 'Waiting for job', 'wait');
  }, stop);
  run.clock = setInterval(() => pulse(run), 250);
}

toggle.addEventListener('click', event => {
  if (active) return stop('Stopped');
  if (!event.isTrusted) return;
  try { start(); } catch {
    stop('Cannot start');
    hint('Worker unavailable. Check the browser and local pool.', 'bad');
  }
});
function focusChanged() {
  if (active) pulse(active);
}
document.addEventListener('visibilitychange', focusChanged);
window.addEventListener('blur', () => {
  if (active && requiresFocus(active.limit)) stop('Paused');
});
window.addEventListener('focus', focusChanged);
window.addEventListener('pagehide', () => stop('Paused'));
document.addEventListener('freeze', () => stop('Paused'));

async function setup() {
  consent.checked = false;
  duration.value = String(FOREGROUND_MINUTES);
  explainSession();
  if (location.hostname !== '127.0.0.1' || window.self !== window.top) throw Error();
  const [response] = await Promise.all([fetch('/session'), init()]);
  if (!response.ok) throw Error();
  const session = await response.json();
  if (!/^[0-9a-f]{64}$/.test(session.pin) || address_kind(session.sample) !== 'rdin') throw Error();
  pool = session;
  sample.disabled = false;
  validate();
}
setup().catch(() => hint('Start the local test pool and reload this page.', 'bad'));

// A single disposable foreground worker. A stalled or closed page can't
// keep a session alive. Session limits are also enforced by the local relay.
import init, { Miner } from './pkg/dinero_web_miner.js';

let started = false;
let ended = false;
let lease = 0;
let deadline = 0;
let work, socket, duty;
let lastPacket = 0;
let lastReport = 0;
let pendingAt = 0;

function finish(reason) {
  if (ended) return;
  ended = true;
  if (socket) socket.close();
  postMessage({ type: 'end', reason });
  close();
}

function live() {
  if (ended) return false;
  if (Date.now() >= deadline) finish('Complete');
  else if (performance.now() > lease) finish('Paused');
  else if (performance.now() - lastPacket > 12_000 ||
           (pendingAt && performance.now() - pendingAt > 10_000)) finish('Pool timed out');
  return !ended;
}

function send(data) {
  if (!data.length || !live()) return;
  if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 65535) {
    finish('Disconnected');
    return;
  }
  socket.send(data);
}

function report() {
  lastReport = performance.now();
  postMessage({ type: 'sample', attempts: work.attempts(), height: work.height(),
    accepted: work.accepted(), rejected: work.rejected(), pending: work.pending(),
    ready: work.ready() });
}

function tick() {
  if (!live()) return;
  let delay = 40;
  try {
    if (work.ready()) {
      const start = performance.now();
      do {
        const share = work.step();
        if (share.length) {
          pendingAt = performance.now();
          send(share);
          break;
        }
      } while (performance.now() - start < 6 && live());
      delay = Math.ceil((performance.now() - start) * (1 / duty - 1));
    }
    if (!ended && performance.now() - lastReport >= 300) report();
    if (!ended) setTimeout(tick, delay);
  } catch { finish('Work stopped'); }
}

async function start(data) {
  if (location.hostname !== '127.0.0.1' || ![0.25, 0.5].includes(data.duty) ||
      !/^[0-9a-f]{64}$/.test(data.pin)) throw Error();
  duty = data.duty;
  deadline = Math.min(data.until, Date.now() + 60_000);
  lastPacket = performance.now();
  lease = lastPacket + 2000;
  await init();
  if (!live()) return;
  work = new Miner(data.address, Uint8Array.from(data.pin.match(/../g), s => parseInt(s, 16)));
  socket = new WebSocket('ws://' + location.host + '/sv2');
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => {
    try { send(work.hello()); } catch { finish('Handshake failed'); }
  };
  socket.onmessage = event => {
    if (!live()) return;
    try {
      if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > 65535) throw Error();
      lastPacket = performance.now();
      send(work.receive(new Uint8Array(event.data)));
      if (!work.pending()) pendingAt = 0;
      report();
    } catch { finish('Pool message refused'); }
  };
  socket.onclose = socket.onerror = () => finish('Disconnected');
  tick();
}

onmessage = ({ data }) => {
  if (data.type === 'visible' && started) lease = performance.now() + 2000;
  if (data.type !== 'start' || started) return;
  started = true;
  start(data).catch(() => finish('Cannot start'));
};

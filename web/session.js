import { desktop } from './defaults.js';
import { protocolFor, remainingMs, requiresFocus } from './limits.js';
import { Miner } from './pkg/dinero_web_miner.js';

// One server identity, reward script, connection and share sequence per tab.
// Workers get disjoint nonces. A late result cannot cross a job boundary.
export function openSession({address, pin, duty, count, limit}, sample, stop) {
  const protocol = protocolFor(limit.minutes);
  if ((!requiresFocus(limit) && !desktop(navigator)) || !remainingMs(limit) ||
      document.hidden || !document.hasFocus() || location.hostname !== '127.0.0.1' || ![1,2].includes(count) ||
      ![0.25,0.5].includes(duty) || !/^[0-9a-f]{64}$/.test(pin)) throw Error();
  const client = new Miner(address, Uint8Array.from(pin.match(/../g), s => parseInt(s, 16)));
  const workers = [];
  let socket;
  let closed = false;
  let serial = 0;
  let attempts = 0;
  let assignment = new Uint8Array();
  let lastPacket = performance.now();
  let pendingAt = 0;

  function close() {
    if (closed) return;
    closed = true;
    for (const worker of workers) worker.terminate();
    socket?.close();
    client.free();
  }

  function live() {
    if (closed) return false;
    if (!remainingMs(limit)) stop('Complete');
    else if (requiresFocus(limit) && (document.hidden || !document.hasFocus())) stop('Paused');
    else if (performance.now() - lastPacket > 12_000 ||
             (pendingAt && performance.now() - pendingAt > 10_000)) stop('Pool timed out');
    return !closed;
  }

  function pulse() {
    if (live()) for (const worker of workers) worker.postMessage({ type: 'pulse' });
  }

  function send(data) {
    if (!data.length || !live()) return;
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 65535) {
      stop('Disconnected');
      return;
    }
    socket.send(data);
  }

  function report() {
    if (closed) return;
    sample({ attempts, height: client.height(), accepted: client.accepted(),
      rejected: client.rejected(), pending: client.pending(), ready: client.ready() });
  }

  function assign() {
    if (closed) return;
    const next = client.assignment();
    if (next.length !== assignment.length || !next.every((v,i) => v === assignment[i])) {
      assignment = next;
      serial++;
      for (const worker of workers) worker.postMessage({ type: 'task', assignment, serial });
    }
    report();
  }

  function receive(index, data) {
    if (!live()) return;
    if (data.type !== 'work') return stop('Worker stopped');
    attempts += data.delta;
    if (data.nonce === undefined || data.serial !== serial || !client.ready()) return report();
    try {
      if (data.nonce % count !== index) throw Error();
      // Verify the winning nonce against the current authenticated job before
      // submitting it. Invalidate both workers' copies in the same UI turn.
      const share = client.submit(data.nonce);
      pendingAt = performance.now();
      assign();
      send(share);
    } catch { stop('Work stopped'); }
  }

  try {
    for (let index = 0; index < count; index++) {
      const worker = new Worker('/worker.js', { type: 'module' });
      workers.push(worker);
      worker.onmessage = ({data}) => receive(index,data);
      worker.onerror = worker.onmessageerror = () => { if (!closed) stop('Worker stopped'); };
      worker.postMessage({type:'start', index, count, limit, duty});
    }
    const endpoint = 'ws://' + location.host + '/sv2';
    socket = protocol ? new WebSocket(endpoint, protocol) : new WebSocket(endpoint);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      if (!live()) return;
      if (socket.protocol !== (protocol || '')) return stop('Session limit refused');
      try { send(client.hello()); } catch { stop('Handshake failed'); }
    };
    socket.onmessage = event => {
      if (!live()) return;
      try {
        if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > 65535) throw Error();
        lastPacket = performance.now();
        send(client.receive(new Uint8Array(event.data)));
        if (closed) return;
        if (!client.pending()) pendingAt = 0;
        assign();
      } catch { stop('Pool message refused'); }
    };
    socket.onclose = socket.onerror = () => {
      if (!closed) stop(remainingMs(limit) ? 'Disconnected' : 'Complete');
    };
    return { pulse, close };
  } catch (error) {
    close();
    throw error;
  }
}

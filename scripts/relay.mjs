import { createConnection } from 'node:net';
import { WebSocketServer } from 'ws';
import { host } from './fixture.mjs';
import { desktop } from '../web/defaults.js';
import { FOREGROUND_MINUTES, protocolMinutes, startLimit, remainingMs } from '../web/limits.js';

const MAX = 65535;
export function allowed(req, origin) {
  const minutes = protocolMinutes(req.headers['sec-websocket-protocol']);
  if (!minutes) return false;
  if (minutes !== FOREGROUND_MINUTES &&
      (!desktop({userAgent:req.headers['user-agent']}) || req.headers['sec-ch-ua-mobile'] === '?1')) return false;
  return req.method === 'GET' && req.url === '/sv2' && req.headers.origin === origin
    && 'http://' + req.headers.host === origin;
}

// The local launcher supplies the only possible destination. The relay
// understands the TCP u24 packet boundary, never the inner mining messages.
export function relay(server, port, origin) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req, origin) || wss.clients.size >= 4) return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => {
      const pool = createConnection({ host, port });
      const limit = startLimit(protocolMinutes(ws.protocol || undefined));
      const expires = setTimeout(stop, remainingMs(limit));
      let buf = Buffer.alloc(0);
      let since = Date.now();
      let messages = 0;
      function stop() {
        clearTimeout(expires);
        pool.destroy();
        ws.terminate();
      }
      pool.setTimeout(15_000, stop);
      for (const stream of [ws, pool]) {
        stream.on('error', stop);
        stream.once('close', stop);
      }
      ws.on('message', (packet, binary) => {
        if (!remainingMs(limit)) return stop();
        if (Date.now() - since > 1000) { since = Date.now(); messages = 0; }
        if (!binary || ++messages > 20 || packet.length < 1 || packet.length > MAX ||
            pool.writableLength > MAX) return stop();
        const prefix = Buffer.alloc(3);
        prefix.writeUIntLE(packet.length, 0, 3);
        pool.write(Buffer.concat([prefix, packet]));
      });
      pool.on('data', data => {
        if (!remainingMs(limit)) return stop();
        buf = Buffer.concat([buf, data]);
        while (buf.length >= 3) {
          const size = buf.readUIntLE(0, 3);
          if (!size || size > MAX || ws.bufferedAmount > MAX) return stop();
          if (buf.length < size + 3) break;
          ws.send(buf.subarray(3, size + 3), { binary: true }, err => { if (err) stop(); });
          buf = buf.subarray(size + 3);
        }
      });
    });
  });
  return () => {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  };
}

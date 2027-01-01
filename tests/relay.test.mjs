import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as httpServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import WebSocket from 'ws';
import { allowed, relay } from '../scripts/relay.mjs';
import { protocolFor } from '../web/limits.js';

const ip = '127.0.0.1';

test('long connections require a single supported desktop session at the same origin', () => {
  const host = ip + ':51234';
  const origin = 'http://' + host;
  const request = (protocol, extra = {}) => allowed({ method: 'GET', url: '/sv2', headers: {
    host, origin, 'user-agent': 'Macintosh', 'sec-websocket-protocol': protocol, ...extra,
  } }, origin);
  for (const minutes of [5, 15, 30, 60]) assert.ok(request(protocolFor(minutes)));
  for (const value of ['', 'dinero-background-1m', 'dinero-background-61m',
    'dinero-background-060m', 'dinero-background-60m, dinero-background-5m']) {
    assert.equal(request(value), false);
  }
  for (const change of [
    { 'user-agent': undefined }, { 'user-agent': 'Linux Android' }, { 'sec-ch-ua-mobile': '?1' },
    { host: 'example.org' }, { origin: 'https://example.org' },
  ]) assert.equal(request(protocolFor(60), change), false);
  assert.ok(request(undefined, { 'user-agent': 'Linux Android' }));
});

// Use a framed echo on loopback. No mining, external services or test wallets.
test('relay stops forwarding at the selected deadline even with active traffic',
  { timeout: 10_000 }, async t => {
    const echo = tcpServer(socket => socket.pipe(socket));
    const http = httpServer();
    t.after(() => { http.close(); echo.close(); });
    await once(echo.listen(0, ip), 'listening');
    await once(http.listen(0, ip), 'listening');
    const host = ip + ':' + http.address().port;
    const origin = 'http://' + host;
    const close = relay(http, echo.address().port, origin);
    t.after(close);
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);

    for (const minutes of [1, 5, 60]) {
      const started = now;
      const options = { origin, headers: { 'User-Agent': 'X11' } };
      const socket = new WebSocket('ws://' + host + '/sv2', protocolFor(minutes) ?? [], options);
      await once(socket, 'open');
      assert.equal(socket.protocol, protocolFor(minutes) ?? '');
      const messages = [];
      socket.on('message', data => messages.push(data[0]));
      const message = once(socket, 'message');
      now = started + minutes * 60_000 - 1;
      socket.send(Buffer.from([1]));
      await message;
      now++;
      const closed = once(socket, 'close');
      socket.send(Buffer.from([2]));
      await closed;
      assert.deepEqual(messages, [1]);
    }
  });

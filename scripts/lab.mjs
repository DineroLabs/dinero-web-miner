import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { fixture, host } from './fixture.mjs';
import { relay } from './relay.mjs';
import { observer } from './blocks.mjs';

process.umask(0o077);
const files = new Map([
  ['/', 'text/html; charset=utf-8'], ['/style.css', 'text/css'],
  ['/dinero.svg', 'image/svg+xml'],
  ['/limits.js', 'text/javascript'],
  ['/defaults.js', 'text/javascript'], ['/session.js', 'text/javascript'],
  ['/app.js', 'text/javascript'], ['/worker.js', 'text/javascript'],
  ['/pkg/dinero_web_miner.js', 'text/javascript'],
  ['/pkg/dinero_web_miner_bg.wasm', 'application/wasm']
]);
let lab, origin, stopRelay, readBlock;
let stopping = false;

const server = createServer(async (req, res) => {
  const error = code => { res.writeHead(code); res.end(); };
  if (req.method !== 'GET' || !origin || 'http://' + req.headers.host !== origin ||
      (req.headers.origin && req.headers.origin !== origin) ||
      !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) return error(403);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'",
    "img-src 'self'", "worker-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
    "connect-src 'self' " + origin.replace('http:', 'ws:') + '/sv2'
  ].join('; '));
  try {
    if (req.url === '/session' || req.url === '/block') {
      const data = req.url === '/session' ? { pin: lab.pin, sample: lab.sample } : await readBlock();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(data));
    }
    if (req.url === '/favicon.ico') return error(204);
    if (!files.has(req.url)) return error(404);
    const file = req.url === '/' ? '/index.html' : req.url;
    const body = await readFile(new URL('../web' + file, import.meta.url));
    res.writeHead(200, { 'Content-Type': files.get(req.url) });
    res.end(body);
  } catch { error(503); }
});

async function finish(failed = false) {
  if (stopping) return;
  stopping = true;
  if (failed) {
    console.error('Local test process exited. Closing the lab.');
    process.exitCode = 1;
  }
  stopRelay?.();
  if (server.listening) {
    server.close();
    server.closeAllConnections();
  }
  await lab?.close();
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => finish());

try {
  lab = await fixture(() => finish(true));
  if (stopping) await lab.close();
  else {
    readBlock = observer(lab.rpc);
    server.listen(0, host);
    await once(server, 'listening');
    origin = 'http://' + host + ':' + server.address().port;
    stopRelay = relay(server, lab.poolPort, origin);
    console.log('Disposable Dinero regtest • no real DIN • Ctrl-C to close\n' + origin);
    if (process.platform === 'darwin' && process.argv.includes('--open')) {
      execFile('/usr/bin/open', [origin], err => {
        if (err) console.error('Open the loopback address above in your browser.');
      });
    }
  }
} catch (error) {
  await finish(true);
  throw error;
}

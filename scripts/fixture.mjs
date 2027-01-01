// A disposable chain with no peers. Only this process can read the RPC cookie.
// The browser never supplies a host, port, wallet, executable, or RPC method.
import { execFileSync, spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createServer, createConnection } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

export const host = '127.0.0.1';

async function availablePorts(n) {
  const sockets = [];
  try {
    for (let i = 0; i < n; i++) {
      const s = createServer();
      s.listen(0, host);
      await once(s, 'listening');
      sockets.push(s);
    }
    return sockets.map(s => s.address().port);
  } finally {
    await Promise.all(sockets.map(s => new Promise(resolve => s.close(resolve))));
  }
}

async function ready(child, check) {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null || child.signalCode || child.failure) break;
    try { if (await check()) return; } catch { /* startup */ }
    await sleep(100);
  }
  throw new Error('Regtest process failed its startup check. Check the binary versions.');
}

export async function fixture(onExit) {
  const { DINEROD_BIN: daemon, SV2_POOL_BIN: pool } = process.env;
  for (const file of [daemon, pool]) {
    if (!file || !isAbsolute(file)) throw new Error('Set DINEROD_BIN and SV2_POOL_BIN to absolute paths.');
    await access(file);
  }
  const root = await mkdtemp(join(tmpdir(), 'dinero-web-regtest-'));
  const data = join(root, 'node');
  const key = join(root, 'noise');
  const cookie = join(data, '.cookie');
  const children = [];
  let closing = false;
  function start(program, args) {
    const child = spawn(program, args, { cwd: root, stdio: 'ignore',
      env: { HOME: root, TMPDIR: root, PATH: process.env.PATH } });
    children.push(child);
    child.on('error', () => { child.failure = true; });
    child.once('exit', () => { if (!closing) onExit(); });
    return child;
  }
  async function close() {
    if (closing) return;
    closing = true;
    for (const child of children.reverse()) {
      if (!child.pid || child.exitCode !== null || child.signalCode) continue;
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      const t = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(t);
    }
    await rm(root, { recursive: true, force: true });
  }
  try {
    await mkdir(data, { mode: 0o700 });
    const [rpcPort, walletPort, poolPort] = await availablePorts(3);
    const rpcUrl = 'http://' + host + ':' + rpcPort;
    const node = start(daemon, ['--regtest', '--listen=0', '--p2p.offline=1',
      '--connect=127.0.0.1:1', '--lightning.oracles.enable=0', '--rpc', '--rpcbind=' + host,
      '--rpcport=' + rpcPort, '--wallet-socket-port=' + walletPort, '--datadir=' + data,
      '--consensus-state-commitment-height=26']);
    async function rpc(method, params = []) {
      const auth = (await readFile(cookie, 'utf8')).trim();
      const response = await fetch(rpcUrl, { method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(auth).toString('base64') },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000) });
      const body = await response.json();
      if (!response.ok || body.error) throw new Error('Local regtest RPC failed at ' + method);
      return body.result;
    }
    await ready(node, async () => (await rpc('getblockcount')) === 0);
    const { first_address } = await rpc('wallet.createhd', ['regtestw', '', false]);
    if (typeof first_address !== 'string') throw new Error('Missing test address');
    const { address: sample } = await rpc('getnewaddress');
    if (typeof sample !== 'string' || sample === first_address) throw new Error('Missing distinct test address');
    // Match the 25-block prefix of the upstream shared_split_e2e fixture.
    await rpc("generatetoaddress", [25, first_address]);
    const pin = execFileSync(pool, ['--tp-key', key, '--print-pubkey'], { cwd: root, encoding: 'utf8' }).trim();
    if (!/^[0-9a-f]{64}$/.test(pin)) throw new Error('Bad pool identity');
    const service = start(pool, ['--bind', host + ':' + poolPort, '--ops-bind=', '--cookie', cookie,
      '--rpc-url', rpcUrl, '--tp-key', key, '--payout-address', first_address,
      '--payout-address-file', join(root, 'operator'), '--shared-fee-bps-file', join(root, 'fee'),
      '--pplns-journal', join(root, 'window'), '--state-commitment-height', '1',
      '--utreexo-maturity-leaf-height', '20', '--shared-fee-bps', '1000',
      '--share-leading-bits', '17', '--vardiff-target-seconds', '0', '--poll-secs', '1',
      '--refresh-same-tip-secs', '5']);
    await ready(service, async () => {
      const s = createConnection(poolPort, host);
      try { await once(s, 'connect'); return true; } finally { s.destroy(); }
    });
    return { pin, sample, poolPort, close, rpc };
  } catch (e) {
    await close();
    throw e;
  }
}

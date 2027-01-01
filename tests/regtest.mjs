// Explicit, bounded local integration test. Never connected to a public pool.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import init, { Miner, WorkerJob, destination } from '../web/pkg/dinero_web_miner.js';
import { fixture, host } from '../scripts/fixture.mjs';
import { outputs } from '../scripts/blocks.mjs';
import { relay } from '../scripts/relay.mjs';

const hex = bytes => Buffer.from(bytes).toString('hex');
const delay = ms => sleep(ms);
const wasm = new URL('../web/pkg/dinero_web_miner_bg.wasm', import.meta.url);
await init({ module_or_path: await readFile(wasm) });

async function submitOnce(origin, address, pin, height) {
  const client = new Miner(address, Buffer.from(pin,'hex'));
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/sv2', { origin });
  let failure, assigned;
  let workers = [];
  const count = height % 2 ? 1 : 2;
  ws.on('error', e => { failure = e; });
  ws.on('message', packet => {
    try {
      const reply = client.receive(packet);
      if (reply.length) ws.send(reply);
    } catch (e) { failure = e; }
  });
  try {
    await once(ws,'open', { signal: AbortSignal.timeout(3000) });
    ws.send(client.hello());
    const until = Date.now() + 12000;
    while (!client.accepted() && !client.rejected() && Date.now() < until) {
      if (failure) throw failure;
      if (ws.readyState !== WebSocket.OPEN) throw Error('Pool disconnected');
      if (client.ready() && client.height() === height) {
        const next = Buffer.from(client.assignment());
        if (!assigned?.equals(next)) {
          workers.forEach(worker => worker.free());
          workers = Array.from({length: count}, (_, i) => new WorkerJob(next, i, count));
          assigned = next;
        }
        for (const worker of workers) {
          const nonce = worker.step();
          if (nonce !== undefined) {
            ws.send(client.submit(nonce));
            break;
          }
        }
      }
      await delay(3);
    }
    assert.equal(client.accepted(), 1);
    assert.equal(client.rejected(), 0);
  } finally {
    ws.terminate();
    workers.forEach(worker => worker.free());
    client.free();
  }
}

async function coinbase(rpc, height) {
  for (let n = 0; n < 80; n++) {
    if (await rpc('getblockcount') === height) {
      const hash = await rpc('getblockhash', [height]);
      const result = outputs(await rpc('getblock', [hash,0]));
      return new Map(result.map(o => [o.script, BigInt(o.una)]));
    }
    await delay(100);
  }
  throw Error('The daemon never accepted the expected test block');
}

const lab = await fixture(() => { process.exitCode = 1; });
const server = createServer((req,res) => { res.writeHead(404); res.end(); });
let close;
try {
  server.listen(0,host);
  await once(server,'listening');
  const origin = 'http://' + host + ':' + server.address().port;
  close = relay(server, lab.poolPort, origin);
  const alice = lab.sample;
  const { address: bob } = await lab.rpc('getnewaddress');
  const a = hex(destination(alice)), b = hex(destination(bob));
  assert.notEqual(a, b);

  // Work is recorded after a template is built. An acknowledgement alone
  // does not mean the submitted template contained the worker's output.
  await submitOnce(origin, alice, lab.pin, 26);
  const first = await coinbase(lab.rpc, 26);
  assert.equal(first.has(a), false);
  await submitOnce(origin, bob, lab.pin, 27);
  const second = await coinbase(lab.rpc, 27);
  assert.equal(second.get(a), 9_000_000_000n);
  assert.equal(second.has(b), false);
  await submitOnce(origin, alice, lab.pin, 28);
  const split = await coinbase(lab.rpc, 28);
  assert.equal(split.get(a), 4_500_000_000n);
  assert.equal(split.get(b), 4_500_000_000n);
  assert.equal(split.size, 3);
  assert.equal([...split.values()].reduce((t,n) => t+n), 10_000_000_000n);
  console.log('Regtest passed. Three accepted shares, then verified 45 + 45 + 10 test DIN in block 28.');

  if (process.argv.includes('--capacity')) {
    // Equal difficulty, so double the shares means double the weight. Alice
    // has two shares already. Bring nineteen other contributors to two each.
    let height = 28;
    async function next(address) {
      await submitOnce(origin, address, lab.pin, ++height);
      return coinbase(lab.rpc, height);
    }
    await next(bob);
    const heavy = new Set([a,b]);
    while (heavy.size < 20) {
      const { address } = await lab.rpc('getnewaddress');
      const script = hex(destination(address));
      assert.ok(!heavy.has(script));
      heavy.add(script);
      await next(address);
      await next(address);
    }
    const { address: small } = await lab.rpc('getnewaddress');
    const smallScript = hex(destination(small));
    assert.ok(!heavy.has(smallScript));
    await next(small);
    // The small share is accepted and present in the next template's
    // accounting window. Observe the cutoff in the actual block outputs.
    const full = await next(alice);
    assert.equal(full.size, 21);
    assert.ok(!full.has(smallScript));
    for (const id of heavy) assert.equal(full.get(id), 450_000_000n);
    assert.equal([...full.values()].reduce((t,n) => t+n), 10_000_000_000n);
    console.log('Capacity passed. Block ' + height + ' paid all 20 larger contributors and the pool. The smaller contributor had an accepted share but no output.');
  }
} finally {
  close?.();
  server.close();
  await lab.close();
}

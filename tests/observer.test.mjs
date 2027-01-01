import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputs, observer } from '../scripts/blocks.mjs';
import { allowed } from '../scripts/relay.mjs';

const script = '5120' + 'ca'.repeat(32);
function block(amount = 123456789n, witness = false) {
  const coin = Buffer.alloc(8);
  coin.writeBigUInt64LE(amount);
  return '00'.repeat(128) + '01' + '02000000' + (witness ? '0001' : '') +
    '01' + '00'.repeat(32) + 'ffffffff' + '02aaaa' + 'ffffffff' +
    '02' + coin.toString('hex') + '22' + script + '00'.repeat(8) + '016a' + '00000000';
}

test('observer reads real amounts as integers and excludes commitment outputs', () => {
  assert.deepEqual(outputs(block()), [{ script, una: '123456789' }]);
  assert.deepEqual(outputs(block(9007199254740993n, true)), [{ script, una: '9007199254740993' }]);
  assert.deepEqual(outputs(block(0n)), []);
});
test('malformed block data cannot create a payment', () => {
  for (const raw of ['', 'xx', '1', block().slice(0, -30), '00'.repeat(129), 'ff'.repeat(220)])
    assert.throws(() => outputs(raw));
});
test('concurrent reads share a local lookup of one specific block', async () => {
  const calls = [];
  const read = observer(async (method, params) => {
    calls.push([method, params]);
    if (method === 'getblockcount') return 3;
    if (method === 'getblockhash') return 'ab'.repeat(32);
    if (method === 'getblock') return block();
    throw Error();
  });
  const [a,b] = await Promise.all([read(),read()]);
  assert.deepEqual(a,b);
  assert.equal(a.height,3);
  assert.deepEqual(calls, [['getblockcount',undefined],['getblockhash',[3]],['getblock',[a.hash,0]]]);
});
test('only the fixed local origin, host and WebSocket path can upgrade', () => {
  const host = '127.0.0.1:51234';
  const origin = 'http://' + host;
  const good = {method:'GET',url:'/sv2',headers:{origin,host}};
  assert.ok(allowed(good,origin));
  for (const change of [
    {method:'POST'}, {url:'/sv2?pool=other'}, {headers:{host}},
    {headers:{host,origin:'https://example.org'}},
    {headers:{origin,host:'example.org'}},
    {headers:{origin,host,'sec-websocket-protocol':'other'}}
  ]) assert.equal(allowed({...good,...change},origin),false);
});

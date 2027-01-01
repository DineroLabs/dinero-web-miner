// Local test-chain observer. Parse the actual coinbase instead of treating
// a pool acknowledgement, a window percentage or an estimate as a payout.
export function outputs(hex) {
  if (typeof hex !== 'string' || !/^(?:[0-9a-fA-F]{2})+$/.test(hex) || hex.length > 8_000_000)
    throw new Error('Invalid block hex');
  const block = Buffer.from(hex, 'hex');
  let i = 128; // Dinero header, including Utreexo root and reserved tail
  function take(n) {
    if (n > block.length - i) throw new Error('Truncated coinbase');
    i += n;
    return block.subarray(i - n, i);
  }
  function count() {
    const first = take(1)[0];
    if (first < 253) return first;
    if (first === 253) return take(2).readUInt16LE();
    if (first === 254) return take(4).readUInt32LE();
    throw new Error('Unexpected length');
  }
  if (!count()) throw new Error('Missing coinbase');
  take(4);
  if (block[i] === 0 && block[i + 1] === 1) take(2);
  if (count() !== 1) throw new Error('Unexpected coinbase input count');
  if (!take(32).equals(Buffer.alloc(32)) || take(4).readUInt32LE() !== 0xffffffff)
    throw new Error('Expected a coinbase input');
  take(count());
  take(4);
  const n = count();
  if (n > 128) throw new Error('Unexpected regtest output count');
  const paid = [];
  for (let j = 0; j < n; j++) {
    const amount = take(8).readBigUInt64LE();
    const script = take(count()).toString('hex');
    if (/^5120[0-9a-f]{64}$/.test(script) && amount > 0n) {
      paid.push({ script, una: amount.toString() });
    }
  }
  return paid;
}

export function observer(rpc) {
  let last;
  let observedAt = 0;
  let pending;
  async function read() {
    const height = await rpc('getblockcount');
    if (!Number.isSafeInteger(height) || height < 0) throw new Error('Bad height');
    const hash = await rpc('getblockhash', [height]);
    if (last?.hash !== hash) {
      const paid = height ? outputs(await rpc('getblock', [hash, 0])) : [];
      last = { height, hash, paid };
    }
    observedAt = Date.now();
    return last;
  }
  return () => {
    if (Date.now() - observedAt < 400) return last;
    pending ??= read().finally(() => { pending = undefined; });
    return pending;
  };
}

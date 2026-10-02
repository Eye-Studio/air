import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../engine/terrain/asset-loader.js', import.meta.url), 'utf8');
const mesh = Uint8Array.of(1, 2, 3, 4, 5, 6);
const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', mesh)).toString('hex');
const manifest = { version: 1, mesh: { file: 'earth.mesh.bin' }, meshSha256: hash };
const encode = value => new TextEncoder().encode(JSON.stringify(value));

function harness() {
  const timers = new Map();
  let id = 0;
  const context = vm.createContext({
    window: {}, ArrayBuffer, Uint8Array, TextDecoder, AbortController,
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); },
  });
  vm.runInContext(source, context);
  const calls = [];
  const patch = { queryLocal() {} };
  return {
    loader: context.window.EngineTerrainAssetLoader, timers, calls, patch,
    options: {
      manifestUrl: '/terrain/pack.json', crypto: webcrypto,
      runtimePatch: { load(m, bytes) { calls.push({ manifest: m, bytes }); return patch; } },
    },
  };
}

function streamed(chunks, { headers = {}, signal, stall = false } = {}) {
  let canceled = 0;
  let remove = () => {};
  const body = new ReadableStream({
    start(controller) {
      const abort = () => controller.error(signal.reason);
      if (signal) {
        if (signal.aborted) abort();
        else {
          signal.addEventListener('abort', abort, { once: true });
          remove = () => signal.removeEventListener('abort', abort);
        }
      }
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!stall) { controller.close(); remove(); }
    },
    cancel() { canceled++; remove(); },
  });
  return { response: new Response(body, { headers }), body, get canceled() { return canceled; } };
}

function fetchPair(first, second, requests = []) {
  return async (url, init) => {
    requests.push({ url, init });
    if (init.signal?.aborted) throw init.signal.reason;
    return requests.length === 1 ? first.response : second.response;
  };
}

test('real Response/ReadableStream chunks verify WebCrypto before runtime activation', async () => {
  const h = harness();
  const bytes = encode({ ...manifest, meshSha256: hash.toUpperCase() });
  const first = streamed([bytes.slice(0, 23), bytes.slice(23)]);
  const second = streamed([mesh.slice(0, 2), mesh.slice(2)]);
  const requests = [];
  const result = await h.loader.load({ ...h.options, fetch: fetchPair(first, second, requests),
    maxManifestBytes: bytes.length, maxMeshBytes: mesh.length });
  assert.equal(result, h.patch);
  assert.deepEqual(new Uint8Array(h.calls[0].bytes), mesh);
  assert.deepEqual(requests.map(r => r.url), ['/terrain/pack.json', '/terrain/earth.mesh.bin']);
  assert.ok(requests.every(r => r.init.method === 'GET' && r.init.cache === 'no-cache'));
  assert.equal(first.body.locked, false);
  assert.equal(second.body.locked, false);
  assert.equal(h.timers.size, 0);
});

for (const stage of ['manifest', 'mesh']) {
  for (const contentLength of [undefined, '1', 'not-a-number']) {
    test(`${stage} stream enforces actual bytes with content-length ${contentLength}`, async () => {
      const h = harness();
      const headers = contentLength === undefined ? {} : { 'content-length': contentLength };
      const over = streamed([Uint8Array.of(1, 2), Uint8Array.of(3, 4)], { headers, stall: true });
      const first = stage === 'manifest' ? over : streamed([encode(manifest)]);
      const second = stage === 'mesh' ? over : streamed([mesh]);
      await assert.rejects(h.loader.load({ ...h.options, fetch: fetchPair(first, second),
        [stage === 'manifest' ? 'maxManifestBytes' : 'maxMeshBytes']: 3 }), /streamed body exceeds 3/);
      assert.equal(over.canceled, 1);
      assert.equal(over.body.locked, false);
      assert.equal(h.calls.length, 0);
      assert.equal(h.timers.size, 0);
    });
  }
}

for (const stage of ['manifest', 'mesh']) {
  test(`${stage} oversized header cancels the unread network body`, async () => {
    const h = harness();
    const over = streamed([], { headers: { 'content-length': '9999' }, stall: true });
    try {
      await assert.rejects(h.loader.load({ ...h.options,
        fetch: fetchPair(stage === 'manifest' ? over : streamed([encode(manifest)]), over),
        [stage === 'manifest' ? 'maxManifestBytes' : 'maxMeshBytes']: 3 }), /content-length/);
      assert.equal(over.canceled, 1);
    } finally { await over.body.cancel(); }
  });
}

for (const option of ['maxManifestBytes', 'maxMeshBytes']) {
  for (const value of [NaN, Infinity, -1, 0, 1.5, '6']) {
    test(`${option} rejects malformed ${String(value)}`, async () => {
      const h = harness();
      await assert.rejects(h.loader.load({ ...h.options, [option]: value,
        fetch: fetchPair(streamed([encode(manifest)]), streamed([mesh])) }), /invalid byte budget/);
      assert.equal(h.calls.length, 0);
      assert.equal(h.timers.size, 0);
    });
  }
}

test('invalid budgets reject before fetching any network body', async () => {
  const h = harness();
  const requests = [];
  await assert.rejects(h.loader.load({ ...h.options, maxMeshBytes: NaN,
    fetch: fetchPair(streamed([encode(manifest)]), streamed([mesh]), requests) }), /invalid byte budget/);
  assert.equal(requests.length, 0);
});

for (const value of [NaN, Infinity, -1, '20']) {
  test(`timeoutMs rejects malformed ${String(value)} before fetching`, async () => {
    const h = harness();
    const requests = [];
    await assert.rejects(h.loader.load({ ...h.options, timeoutMs: value,
      fetch: fetchPair(streamed([encode(manifest)]), streamed([mesh]), requests) }), /timeout/i);
    assert.equal(requests.length, 0);
  });
}

for (const trigger of ['external abort', 'timeout']) {
  test(`${trigger} rejects a pending real stream read and releases gate resources`, async () => {
    const h = harness();
    const external = new AbortController();
    let added = 0;
    let removed = 0;
    const signal = {
      get aborted() { return external.signal.aborted; },
      get reason() { return external.signal.reason; },
      addEventListener(...args) { added++; external.signal.addEventListener(...args); },
      removeEventListener(...args) { removed++; external.signal.removeEventListener(...args); },
    };
    let network;
    const pending = h.loader.load({ ...h.options, signal, timeoutMs: 15,
      fetch: async (_url, init) => {
        network = streamed([], { signal: init.signal, stall: true });
        return network.response;
      } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(network.body.locked, true);
    const rejected = assert.rejects(pending, /stop|timeout/);
    if (trigger === 'external abort') external.abort(new Error('stop'));
    else [...h.timers.values()][0].fn();
    await rejected;
    assert.equal(network.body.locked, false);
    assert.equal(h.timers.size, 0);
    assert.equal(added, 1);
    assert.equal(removed, 1);
    assert.equal(h.calls.length, 0);
  });
}

test('pre-aborted signal is forwarded and gate cleaned without activation', async () => {
  const h = harness();
  const controller = new AbortController();
  controller.abort(new Error('already stopped'));
  await assert.rejects(h.loader.load({ ...h.options, signal: controller.signal,
    fetch: fetchPair(streamed([encode(manifest)]), streamed([mesh])) }), /already stopped/);
  assert.equal(h.timers.size, 0);
  assert.equal(h.calls.length, 0);
});

for (const trigger of ['abort', 'timeout']) {
test(`${trigger} while WebCrypto is pending cannot activate the runtime patch`, async () => {
  const h = harness();
  const controller = new AbortController();
  let finishDigest;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const pending = h.loader.load({ ...h.options, signal: controller.signal,
    crypto: { subtle: { digest() {
      started();
      return new Promise(resolve => { finishDigest = resolve; });
    } } },
    fetch: fetchPair(streamed([encode(manifest)]), streamed([mesh])) });
  await ready;
  if (trigger === 'abort') controller.abort(new Error('stop during digest'));
  else [...h.timers.values()][0].fn();
  finishDigest(Uint8Array.from(Buffer.from(hash, 'hex')).buffer);
  await assert.rejects(pending, /stop during digest|timeout/);
  assert.equal(h.calls.length, 0);
});
}

for (const [name, first, second, error] of [
  ['checksum mismatch', encode({ ...manifest, meshSha256: '0'.repeat(64) }), mesh, /SHA-256 mismatch/],
  ['malformed checksum', encode({ ...manifest, meshSha256: 'xyz' }), mesh, /64 hex/],
  ['path traversal', encode({ ...manifest, mesh: { file: '../earth.mesh.bin' } }), mesh, /path traversal/],
  ['invalid UTF-8', Uint8Array.of(0xff), mesh, /UTF-8/],
  ['malformed JSON', Uint8Array.of(123), mesh, /JSON parse/],
  ['empty mesh', encode(manifest), new Uint8Array(), /empty body/],
]) {
  test(`${name} never reaches runtime activation`, async () => {
    const h = harness();
    await assert.rejects(h.loader.load({ ...h.options,
      fetch: fetchPair(streamed([first]), streamed([second])) }), error);
    assert.equal(h.calls.length, 0);
    assert.equal(h.timers.size, 0);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';

const html = readFileSync(new URL('./outward-guard-cost-gpu.html', import.meta.url), 'utf8');
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
assert.ok(script);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ pendingMap = false, pendingQueue = false, queueFailure = false,
  popFailure = false, destroyFailure = false, pendingPipeline = false } = {}) {
  const nodes = { '#run': {}, '#report': {}, '#payload': {} }, timers = new Map(), resources = [];
  let handler, nextTimer = 0, deviceDestroyed = 0, pops = 0, queueStarted = false, mapStarted = false, pipelineStarted = false;
  const lost = deferred(), queue = deferred(), mapping = deferred(), pipelineGate = deferred();
  const code = 'unchanged mocked shader';
  const fixture = { source: { scope: 'mock lifecycle only' }, timing: { rounds: 8, dispatchesPerSample: 16,
    arms: Object.fromEntries(['baseline', 'candidate'].map(arm => [arm, { file: arm + '.wgsl', sha256: hash(code) }])) }, cases: [] };
  const files = new Map();
  if (pendingMap) {
    const spec = { name: 'mapping-lifecycle', count: 1, seeds: [1] };
    for (const [name, length] of [['rays', 64], ['settings', 16], ['packet', 64]]) {
      const bytes = new Uint8Array(length); files.set(name + '.bin', bytes);
      spec[name] = { file: name + '.bin', bytes: length, sha256: hash(bytes) };
    }
    fixture.cases.push(spec);
  }
  const makeResource = value => {
    const resource = { ...value, destroyed: 0, destroy() {
      this.destroyed++;
      if (destroyFailure && this === resources[0]) throw Error('one resource destroy failed');
    } };
    resources.push(resource); return resource;
  };
  const device = {
    lost: lost.promise,
    destroy() { deviceDestroyed++; },
    addEventListener() {}, pushErrorScope() {},
    popErrorScope() { pops++; return popFailure ? Promise.reject(Error('scope rejected')) : Promise.resolve(null); },
    createShaderModule() { return { getCompilationInfo: async () => ({ messages: [] }) }; },
    async createComputePipelineAsync() {
      pipelineStarted = true; if (pendingPipeline) await pipelineGate.promise;
      return { getBindGroupLayout: () => ({}) };
    },
    createQuerySet() { return makeResource({}); },
    createBuffer({ size }) {
      return makeResource({ bytes: new Uint8Array(size), mapState: 'unmapped',
        mapAsync() { mapStarted = true; this.mapState = 'pending';
          return mapping.promise.then(() => { this.mapState = 'mapped'; }); },
        unmap() { this.mapState = 'unmapped'; }, getMappedRange() { return this.bytes.buffer; } });
    },
    createBindGroup: () => ({}),
    createCommandEncoder() { return { finish: () => ({}), copyBufferToBuffer() {}, resolveQuerySet() {},
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }) }; },
    queue: { writeBuffer(buffer, offset, bytes) { buffer.bytes.set(new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength), offset); },
      submit() {}, onSubmittedWorkDone() {
        queueStarted = true;
        if (queueFailure) return Promise.reject(Error('queue rejected'));
        return pendingQueue ? queue.promise : Promise.resolve();
      } },
  };
  nodes['#run'].addEventListener = (event, callback) => { assert.equal(event, 'click'); handler = callback; };
  const encoded = new TextEncoder().encode(JSON.stringify(fixture));
  const context = { document: { querySelector: name => nodes[name] }, location: { hostname: 'localhost' },
    navigator: { gpu: { requestAdapter: async () => ({ features: new Set(['timestamp-query']), requestDevice: async () => device }) } },
    crypto: webcrypto, performance: { now: () => 1 }, TextDecoder, TextEncoder,
    GPUBufferUsage: { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8, STORAGE: 16, UNIFORM: 32 }, GPUMapMode: { READ: 1 },
    setTimeout(callback, ms) { assert.equal(ms, 15000); const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
    async fetch(path) {
      return { arrayBuffer: async () => path.endsWith('cost-fixture.json') ? encoded.buffer : files.get(path.slice(2)).buffer,
        text: async () => code };
    } };
  vm.runInNewContext(script, context);
  return { run: () => handler(), lost, queue, mapping, pipelineGate, timers, resources,
    report: () => JSON.parse(nodes['#payload'].textContent),
    get deviceDestroyed() { return deviceDestroyed; }, get pops() { return pops; },
    get queueStarted() { return queueStarted; }, get mapStarted() { return mapStarted; }, get pipelineStarted() { return pipelineStarted; },
    expire() { assert.equal(timers.size, 1); [...timers.values()][0](); } };
}
async function until(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await tick(); }
  assert.fail('mock lifecycle did not reach expected wait');
}
function cleaned(f) {
  assert.ok(f.deviceDestroyed >= 1); assert.equal(f.timers.size, 0);
  assert.ok(f.resources.every(resource => resource.destroyed === 1));
}

test('rejected final validation scope still destroys every resource/device and publishes ERROR', async () => {
  const f = fixture({ popFailure: true }); await f.run();
  assert.equal(f.report().status, 'ERROR'); assert.match(f.report().error, /scope rejected/);
  assert.equal(f.pops, 1, 'a rejected popped scope must not be popped twice'); cleaned(f);
});

test('negative control: rejected cleanup scope and a failing destroy cannot bypass sibling cleanup or report', async () => {
  const f = fixture({ queueFailure: true, popFailure: true, destroyFailure: true }); await f.run();
  const report = f.report(); assert.equal(report.status, 'ERROR'); assert.match(report.error, /queue rejected/);
  assert.ok(report.errors.some(e => e.includes('Scope cleanup: scope rejected')));
  assert.ok(report.errors.some(e => e.includes('Resource cleanup: one resource destroy failed')));
  assert.equal(f.pops, 1); cleaned(f);
});

test('stalled output map times out, destroys owned device and releases all owned resources', async () => {
  const f = fixture({ pendingMap: true }), run = f.run();
  await until(() => f.mapStarted); assert.equal(f.deviceDestroyed, 0); f.expire(); await run;
  assert.equal(f.report().status, 'ERROR'); assert.match(f.report().error, /Output mapping timed out/); cleaned(f);
  f.mapping.resolve(); await tick(); assert.equal(f.report().status, 'ERROR');
});

test('stalled submitted-work wait is bounded and cannot leave a timer or device live', async () => {
  const f = fixture({ pendingQueue: true }), run = f.run();
  await until(() => f.queueStarted); f.expire(); await run;
  assert.equal(f.report().status, 'ERROR'); assert.match(f.report().error, /Queue drain timed out/); cleaned(f);
});

test('device loss rejects a pending compilation and rejected loss-aware cleanup still destroys device', async () => {
  const f = fixture({ pendingPipeline: true }), run = f.run();
  await until(() => f.pipelineStarted); f.lost.resolve({ message: 'mock lost device' }); await run;
  assert.equal(f.report().status, 'ERROR'); assert.match(f.report().error, /Device lost: mock lost device/); cleaned(f);
  f.pipelineGate.resolve(); await tick(); assert.equal(f.report().status, 'ERROR');
});

test('normal bounded completion clears all deadline timers and retains existing report status', async () => {
  const f = fixture(); await f.run(); assert.equal(f.report().status, 'GPU_COMPLETE'); cleaned(f);
});

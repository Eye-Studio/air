import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const runnerURL = new URL('./specular-browser-replay-runner.mjs', import.meta.url);
const source = readFileSync(runnerURL, 'utf8')
  .replace(/^import\s+.*?;\r?\n/gm, '')
  .replaceAll('import.meta.url', JSON.stringify('http://127.0.0.1/tests/specular-browser-replay-runner.mjs'));
const hooks = `
globalThis.hooks = {
  action, checkedRun, failDevice, lifetime,
  get active() { return active; },
  get closing() { return closing; },
  setOwnerDevice(nextOwner, nextDevice) { owner = nextOwner; device = nextDevice; refresh(); },
  setCandidateReady(value) { candidateReady = value; refresh(); }
};`;

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function harness(fetchImpl = () => { throw Error('Unexpected fetch'); }, query = '?real=1') {
  const elements = new Map(), windowListeners = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: id, disabled: false, files: [], listeners: new Map(),
      addEventListener(type, callback) { this.listeners.set(type, callback); },
      emit(type) { return this.listeners.get(type)?.(); },
    });
    return elements.get(id);
  }
  let gpuAccesses = 0;
  const navigator = {};
  Object.defineProperty(navigator, 'gpu', { get() { gpuAccesses++; throw Error('Unexpected GPU access'); } });
  const context = vm.createContext({
    AbortController, URL, URLSearchParams, TextDecoder, navigator, fetch: fetchImpl,
    location: new URL(`http://127.0.0.1/tests/specular-browser-replay.html${query}`),
    document: { getElementById: element },
    window: { addEventListener(type, callback) { windowListeners.set(type, callback); } },
  });
  // Keep runner behavior intact, including its unused dynamic import.
  vm.runInContext(source + hooks, context, { filename: runnerURL.pathname });
  return { hooks: context.hooks, element, pagehide: () => windowListeners.get('pagehide')(),
    get gpuAccesses() { return gpuAccesses; } };
}

test('initialization and file selection do not access GPU or fetch', () => {
  const ui = harness();
  assert.equal(ui.gpuAccesses, 0);
  assert.equal(ui.element('load').disabled, true);
  assert.equal(ui.element('sustained').disabled, true);
  ui.element('capture').files = [{ name: 'capture.airspc', size: 32 }];
  ui.element('capture').emit('change');
  assert.equal(ui.element('load').disabled, false);
  assert.equal(ui.gpuAccesses, 0);
  assert.equal(ui.element('results').textContent, 'results');
});

test('sustained reference button has the explicit fixed-reference label', () => {
  const html = readFileSync(new URL('./specular-browser-replay.html', import.meta.url), 'utf8');
  assert.match(html, /<button id="sustained" disabled>Sustained reference \(8 frames\)<\/button>/);
});

test('sustained reference calls only the fixed eight-frame batch and logs its complete summary', async () => {
  const ui = harness(), gate = deferred();
  const samples = Array.from({ length: 8 }, (_, index) => ({ exact: true,
    mismatchedHalfWords: 0, gpuMilliseconds: index + 1, outputBytes: [123] }));
  let calls = 0;
  ui.hooks.setOwnerDevice({ async runBatch(options) {
    calls++;
    assert.equal(JSON.stringify(options), '{"iterations":8}');
    await gate.promise;
    return { exact: true, samples, iterations: 8, mode: 'single-submit-reference',
      performanceComparable: false, outputBytes: [456] };
  } }, {});
  assert.equal(ui.element('sustained').disabled, false);
  ui.element('sustained').emit('click');
  assert.equal(ui.element('sustained').disabled, true);
  gate.resolve();
  await ui.hooks.active;
  assert.equal(calls, 1);
  const summary = JSON.parse(ui.element('results').textContent.split('\n').at(-1));
  assert.deepEqual(summary, { operation: 'sustained-reference', exact: true,
    samples: samples.map(({ outputBytes, ...sample }) => sample), iterations: 8,
    mode: 'single-submit-reference', performanceComparable: false });
  assert.doesNotMatch(ui.element('results').textContent, /outputBytes/);
  assert.match(ui.element('status').textContent, /finished$/);
  assert.equal(ui.element('sustained').disabled, false);
  assert.equal(ui.gpuAccesses, 0);
  ui.pagehide();
  assert.equal(ui.element('sustained').disabled, true);
  await ui.hooks.closing;
});

test('sustained reference rejects both query-counter diagnostic modes even on forced clicks', async () => {
  for (const candidate of ['query-counters', 'query-retries', 'solar-counters']) {
    const ui = harness(undefined, `?real=1&candidate=${candidate}`);
    let calls = 0;
    ui.hooks.setOwnerDevice({ async runBatch() { calls++; } }, {});
    assert.equal(ui.element('sustained').disabled, true);
    ui.element('sustained').emit('click');
    await ui.hooks.active;
    assert.equal(calls, 0);
    assert.match(ui.element('status').textContent, /ERROR: Instrumentation/);
    assert.equal(ui.gpuAccesses, 0);
  }
});

test('Solar counters use Solar omission and never enter timing benchmark',async()=>{
  const ui=harness(undefined,'?real=1&candidate=solar-counters');
  const calls=[];
  ui.hooks.setOwnerDevice({async run(options){
    calls.push(options);
    if(options.omitStage){const e=Error('Missing Solar counters');e.code='AIR_QUERY_COUNTER_COVERAGE';throw e;}
    return{exact:true,instrumentationOnly:true,performanceComparable:false};
  }},{});
  ui.hooks.setCandidateReady(true);
  assert.equal(ui.element('benchmark').disabled,true);
  assert.equal(ui.element('sustained').disabled,true);
  ui.element('counters').emit('click');await ui.hooks.active;
  assert.equal(calls[0].variant,'solar-counters');
  ui.element('counter-control').emit('click');await ui.hooks.active;
  assert.equal(calls[1].omitStage,'specularSolarLighting');
  assert.match(ui.element('results').textContent,/"rejected":true/);
  assert.equal(ui.gpuAccesses,0);
});

test('sustained reference never accepts numeric failure or a GPU fault before or during the batch', async () => {
  for (const failure of ['numeric', 'before', 'during']) {
    const ui = harness(), device = {};
    let calls = 0;
    ui.hooks.setOwnerDevice({ async runBatch() {
      calls++;
      if (failure === 'during') ui.hooks.failDevice(device, Error('batch GPU fault'));
      return { exact: failure !== 'numeric', samples: [{ exact: failure !== 'numeric',
        mismatchedHalfWords: failure === 'numeric' ? 1 : 0 }], iterations: 8,
        mode: 'single-submit-reference', performanceComparable: false };
    } }, device);
    if (failure === 'before') ui.hooks.failDevice(device, Error('batch GPU fault'));
    ui.element('sustained').emit('click');
    await ui.hooks.active;
    assert.equal(calls, failure === 'before' ? 0 : 1);
    assert.match(ui.element('status').textContent, /ERROR:/);
    assert.doesNotMatch(ui.element('status').textContent, /finished/);
    if (failure === 'numeric') {
      assert.match(ui.element('results').textContent, /"exact":false/);
    } else {
      assert.doesNotMatch(ui.element('results').textContent, /"operation":"sustained-reference"/);
      assert.equal(ui.element('sustained').disabled, true);
    }
  }
});

test('box broadphase is explicit and unknown or duplicate candidates remain blocked', () => {
  const selected = harness(undefined, '?real=1&candidate=box-bounds');
  assert.equal(selected.element('candidate').textContent, 'Prepare box broadphase');
  assert.equal(selected.element('staged').disabled, false);
  assert.equal(selected.gpuAccesses, 0);
  for (const query of ['?real=1&candidate=unknown', '?real=1&candidate=box-bounds&candidate=box-bounds']) {
    const blocked = harness(undefined, query);
    assert.equal(blocked.element('staged').disabled, true);
    assert.equal(blocked.gpuAccesses, 0);
  }
});

test('body-informed orbital bounds require exact opt-in and do not acquire GPU on startup', () => {
  const ui = harness(undefined, '?real=1&candidate=orbital-body-bound');
  assert.equal(ui.element('candidate').textContent, 'Prepare body-informed orbital bound');
  assert.equal(ui.element('staged').disabled, false);
  assert.equal(ui.gpuAccesses, 0);
  const duplicate = harness(undefined, '?real=1&candidate=orbital-body-bound&candidate=orbital-body-bound');
  assert.equal(duplicate.element('staged').disabled, true);
});

test('box preparation status names the selected experiment even on admission error', async () => {
  const ui = harness(undefined, '?real=1&candidate=box-bounds');
  ui.hooks.setOwnerDevice({}, {});
  ui.element('candidate').emit('click');
  await ui.hooks.active;
  assert.match(ui.element('status').textContent, /^Prepare box broadphase: ERROR:/);
  assert.equal(ui.gpuAccesses, 0);
});

test('query counters require explicit opt-in and cannot enter the performance benchmark', async () => {
  const ui = harness(undefined, '?real=1&candidate=query-counters');
  assert.equal(ui.element('candidate').textContent, 'Prepare query counters');
  assert.equal(ui.gpuAccesses, 0);
  let calls = 0;
  ui.hooks.setOwnerDevice({ run() { calls++; } }, {});
  ui.hooks.setCandidateReady(true);
  assert.equal(ui.element('counters').disabled, false);
  assert.equal(ui.element('benchmark').disabled, true);
  ui.element('benchmark').emit('click');
  await ui.hooks.active;
  assert.match(ui.element('status').textContent, /Instrumentation is not a performance candidate/);
  assert.equal(calls, 0);
  const normal = harness();
  normal.hooks.setOwnerDevice({}, {});
  normal.hooks.setCandidateReady(true);
  assert.equal(normal.element('counters').disabled, true);
});

test('counter write control accepts only the explicit missing-coverage error', async () => {
  for (const code of ['AIR_QUERY_COUNTER_COVERAGE', 'other']) {
    const ui = harness(undefined, '?real=1&candidate=query-counters');
    ui.hooks.setOwnerDevice({ async run(options) {
      assert.equal(options.variant, 'query-counters');
      assert.equal(options.omitStage, 'specularExpand');
      throw Object.assign(Error('Missing writes'), { code });
    } }, {});
    ui.hooks.setCandidateReady(true);
    ui.element('counter-control').emit('click');
    await ui.hooks.active;
    assert.equal(ui.element('results').textContent.includes('"negativeControl":true'), code === 'AIR_QUERY_COUNTER_COVERAGE');
  }
});

test('receiver queue controls are explicit and preserve full-output and negative-control gates',async()=>{
  const ui=harness(undefined,'?real=1&candidate=receiver-queue');
  assert.equal(ui.element('candidate').textContent,'Prepare receiver queue');
  assert.equal(ui.gpuAccesses,0);
  assert.equal(ui.element('queue-run').disabled,true);
  const calls=[];
  ui.hooks.setOwnerDevice({async run(options){calls.push(options);return {exact:options.omitReceiverStage!=='scan'};}},{});
  ui.hooks.setCandidateReady(true);
  assert.equal(ui.element('queue-run').disabled,false);
  ui.element('queue-run').emit('click');await ui.hooks.active;
  assert.equal(calls[0].variant,'receiver-queue');
  ui.element('queue-control').emit('click');await ui.hooks.active;
  assert.equal(calls[1].omitReceiverStage,'scan');
  assert.equal(ui.element('status').textContent.includes('ERROR'),false);
  const normal=harness();
  normal.hooks.setOwnerDevice({},{});normal.hooks.setCandidateReady(true);
  assert.equal(normal.element('queue-run').disabled,true);
  normal.element('queue-run').emit('click');await normal.hooks.active;
  assert.match(normal.element('status').textContent,/Explicit compiled receiver queue required/);
});

test('retry attribution is an explicit diagnostic mode with no performance admission', async () => {
  const ui = harness(undefined, '?real=1&candidate=query-retries');
  assert.equal(ui.gpuAccesses, 0);
  assert.equal(ui.element('staged').disabled, false);
  let runs = 0;
  ui.hooks.setOwnerDevice({ async run(options) {
    runs++;
    assert.equal(options.variant, 'query-retries');
    return { exact: true };
  } }, {});
  ui.hooks.setCandidateReady(true);
  assert.equal(ui.element('benchmark').disabled, true);
  ui.element('counters').emit('click');
  await ui.hooks.active;
  assert.equal(runs, 1);
  ui.element('benchmark').emit('click');
  await ui.hooks.active;
  assert.equal(runs, 1);
  assert.match(ui.element('status').textContent, /Instrumentation is not a performance candidate/);
});

test('retired-device faults are ignored; current-device fault stays latched and blocks runs', async () => {
  const ui = harness(), device = {}, oldDevice = {};
  let runs = 0;
  ui.hooks.setOwnerDevice({ async run() { runs++; return { exact: true }; } }, device);
  const initialStatus = ui.element('status').textContent;
  ui.hooks.failDevice(oldDevice, Error('retired fault'));
  assert.equal(ui.element('status').textContent, initialStatus);
  assert.equal(ui.element('twice').disabled, false);
  assert.equal((await ui.hooks.checkedRun()).exact, true);
  ui.hooks.failDevice(device, Error('current fault'));
  for (const id of ['twice', 'expand', 'solar', 'compose', 'mutate']) assert.equal(ui.element(id).disabled, true);
  assert.equal(ui.element('close').disabled, false);
  await assert.rejects(ui.hooks.checkedRun(), /current fault/);
  assert.equal(runs, 1);
  ui.hooks.action('Diagnostic', async () => {});
  await ui.hooks.active;
  assert.match(ui.element('status').textContent, /GPU ERROR: current fault/);
  assert.doesNotMatch(ui.element('status').textContent, /finished/);
  await assert.rejects(ui.hooks.checkedRun(), /current fault/);
  assert.equal(ui.element('twice').disabled, true);
});

test('fault during an exact replay prevents a normal exact-success report', async () => {
  const ui = harness(), device = {}, gate = deferred();
  let runs = 0;
  ui.hooks.setOwnerDevice({ async run() { runs++; await gate.promise; return { exact: true }; } }, device);
  ui.element('twice').emit('click');
  ui.hooks.failDevice(device, Error('late GPU fault'));
  gate.resolve();
  await ui.hooks.active;
  assert.equal(runs, 1);
  assert.match(ui.element('status').textContent, /ERROR: late GPU fault/);
  assert.doesNotMatch(ui.element('results').textContent, /"exact":true/);
  assert.equal(ui.element('twice').disabled, true);
});

test('pagehide aborts stalled staged fetch, then awaits owner close before device destruction', async () => {
  const events = [], closeGate = deferred();
  let signal;
  const ui = harness((url, options) => {
    assert.equal(url.href, 'http://127.0.0.1/tests/capture.airspc');
    signal = options.signal;
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => {
      events.push('fetch-aborted'); reject(Error('fetch aborted'));
    }, { once: true }));
  });
  ui.hooks.setOwnerDevice({ async close() {
    events.push('close-start'); await closeGate.promise; events.push('close-end');
  } }, { destroy() { events.push('device-destroy'); } });
  ui.element('staged').emit('click');
  assert.equal(signal, ui.hooks.lifetime.signal);
  assert.equal(signal.aborted, false);
  ui.pagehide();
  assert.equal(signal.aborted, true);
  await ui.hooks.active;
  // Allow the active.then(release) continuation to enter the gated close.
  await Promise.resolve();
  assert.deepEqual(events, ['fetch-aborted', 'close-start']);
  assert.equal(ui.element('close').disabled, true);
  closeGate.resolve();
  await ui.hooks.closing;
  assert.deepEqual(events, ['fetch-aborted', 'close-start', 'close-end', 'device-destroy']);
  assert.equal(ui.gpuAccesses, 0);
});

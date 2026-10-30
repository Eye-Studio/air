import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./resumable-relief-gpu.html', import.meta.url), 'utf8');
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace("import { timeReliefQueryPair } from './time-relief-query-pair.mjs';", '');
const fixture = () => ({ schema: 1, sources: ['reference', 'candidate'], scope: 'Mock numeric fixture',
  cases: [1, 7, 32, 128].map((q, i) => [i, 2, 3, q, 12, 0, 0, 0]),
  labels: [1, 7, 32, 128].map((quantum, x) => ({ fieldIndex: 0, x, y: 0, height: 2,
    direction: [0, -1, 0], quantum })),
  scenarios: [{ shape: 'flat', packet: Array(16).fill(1) }, { shape: 'slope', packet: Array(16).fill(2) }] });

function host(options = {}) {
  const data = options.fixture || fixture();
  const progress = [];
  const button = { disabled: false, addEventListener(type, fn) { assert.equal(type, 'click'); this.click = fn; } };
  let content = 'Not run';
  const output = { get textContent() { return content; }, set textContent(value) { content = value; progress.push(value); } };
  const buffers = [], captures = [], writes = [], listeners = new Map(), timingCalls = [];
  let requested = 0, destroyed = false, scopes = 0, unmaps = 0;
  const device = {
    limits: { maxStorageBufferBindingSize: 128 << 20, maxBufferSize: 256 << 20, maxComputeWorkgroupsPerDimension: 65535 },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type, fn) => { assert.equal(listeners.get(type), fn); listeners.delete(type); },
    pushErrorScope() { scopes++; },
    async popErrorScope() { scopes--; return options.scopeError ? { message: 'scoped validation' } : null; },
    createShaderModule({ code }) { return { code, async getCompilationInfo() {
      return { messages: options.compileError ? [{ type: 'error', message: 'shader rejected' }] : [] };
    } }; },
    async createComputePipelineAsync({ layout, compute }) {
      assert.equal(layout, 'auto'); assert.equal(compute.entryPoint, 'checkMain');
      return { arm: compute.module.code, getBindGroupLayout: index => { assert.equal(index, 0); return compute.module.code; } };
    },
    createBuffer({ size, usage }) {
      const buffer = { data: new ArrayBuffer(size), usage, destroyed: false, mapped: false,
        destroy() { this.destroyed = true; },
        async mapAsync() {
          if (options.timeout) return new Promise(() => {});
          this.mapped = true;
        },
        getMappedRange() { assert.equal(this.mapped, true); return this.data; },
        unmap() { this.mapped = false; unmaps++; new Uint8Array(this.data).fill(0); },
      };
      buffers.push(buffer); return buffer;
    },
    createBindGroup({ layout, entries }) {
      assert.deepEqual(Array.from(entries, e => e.binding), [0, 1, 18]);
      return { layout, entries };
    },
    createCommandEncoder() {
      let pipeline, group, copy;
      return {
        beginComputePass: () => ({ setPipeline(p) { pipeline = p; }, setBindGroup(index, g) { assert.equal(index, 0); group = g; },
          dispatchWorkgroups(count) { const arm = pipeline.arm === 'candidate' ? 1 : 0;
            assert.equal(count, Math.ceil(data.cases.length / (data.dispatchDivisors?.[arm] || 32))); }, end() {} }),
        copyBufferToBuffer(...args) { copy = args; },
        finish: () => () => {
          const [input, results, packet] = group.entries.map(e => e.resource.buffer);
          const cases = new Float32Array(input.data), relief = new Float32Array(packet.data);
          const values = new Float32Array(results.data);
          assert.ok(values.every(Number.isNaN), 'every dispatch must poison its output');
          const control = cases[3] === 0;
          captures.push({ arm: pipeline.arm, control, packet, cases: Array.from(cases) });
          for (let i = 0; i < data.cases.length; i++) {
            const candidate = pipeline.arm === 'candidate';
            values.set([cases[i * 8] + relief[0] + (candidate && control && !options.noControl ? 1 : 0),
              cases[i * 8 + 4] + (candidate && options.queryMismatch ? 1 : 0), candidate ? 7 : 0, 1234], i * 4);
            if (candidate && options.badSentinel) values[i * 4 + 3] = 0;
            if (options.signedZero) values[i * 4] = candidate ? -0 : 0;
            if (candidate && options.repairMismatch && captures.length % 4 === 0) values[i * 4] += 2;
            if (candidate && options.nonfinite) values[i * 4] = Infinity;
            if (candidate && options.negativeAdvance) values[i * 4 + 2] = -1;
            if (!candidate && options.baselineAdvance) values[i * 4 + 2] = 1;
            if (candidate && options.queryCount !== undefined) values[i * 4 + 1] = options.queryCount;
            if (candidate && options.advanceCount !== undefined) values[i * 4 + 2] = options.advanceCount;
            if (pipeline.arm === 'original' && options.originalMismatch) values[i * 4] += 1;
          }
          if (options.uncaptured) listeners.get('uncapturederror')({ error: { message: 'uncaptured validation' } });
          const [from, fromOffset, to, toOffset, size] = copy;
          new Uint8Array(to.data, toOffset, size).set(new Uint8Array(from.data, fromOffset, size));
        },
      };
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        writes.push({ buffer, data: Array.from(data) });
        new Uint8Array(buffer.data, offset, data.byteLength).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      },
      submit(commands) { commands.forEach(command => command()); },
    },
    destroy() { destroyed = true; },
  };
  const context = vm.createContext({ document: { querySelector: selector => selector === '#run' ? button : output },
    navigator: { gpu: { async requestAdapter() { requested++; return {
      features: { has: name => name === 'timestamp-query' && !options.noTimestamp },
      requestDevice: async value => {
        if (data.timing) assert.deepEqual(Array.from(value.requiredFeatures), ['timestamp-query']);
        return device;
      } }; } } },
    timeReliefQueryPair: async args => { timingCalls.push(args); return { scope: 'mock isolated query', samples: 16 }; },
    fetch: async (url, init) => { assert.equal(url, './resumable-relief-fixture.json'); assert.equal(init.cache, 'no-store');
      return { ok: true, text: async () => JSON.stringify(data) }; },
    GPUBufferUsage: { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4, MAP_READ: 8 }, GPUMapMode: { READ: 1 },
    setTimeout: (fn, ms) => setTimeout(fn, options.timeout ? 1 : ms), clearTimeout });
  vm.runInContext(script, context);
  return { button, output, buffers, captures, writes, listeners, progress, timingCalls,
    validateLabel(expression) {
      return vm.runInContext(`(() => { const f = ${JSON.stringify(fixture())};
        f.labels[0] = ${expression}; return validateFixture(f); })()`, context);
    },
    get requested() { return requested; }, get destroyed() { return destroyed; },
    get scopes() { return scopes; }, get unmaps() { return unmaps; },
    async run() { await button.click(); return JSON.parse(output.textContent); } };
}

test('actual manual handler shares untouched packets, detects control and restores cases with detached readbacks', async () => {
  const h = host();
  assert.equal(h.requested, 0); assert.equal(h.output.textContent, 'Not run');
  const report = await h.run();
  assert.equal(report.status, 'PASS'); assert.equal(report.controlDifferences, 8); assert.equal(report.repairDifferences, 0);
  assert.equal(h.captures.length, 8); assert.equal(h.unmaps, 8);
  for (let i = 0; i < 8; i += 4) {
    const batch = h.captures.slice(i, i + 4);
    assert.deepEqual(batch.map(c => c.arm), ['reference', 'candidate', 'candidate', 'candidate']);
    assert.deepEqual(batch.map(c => c.control), [false, false, true, false]);
    assert.ok(batch.every(c => c.packet === batch[0].packet));
    assert.equal(h.writes.filter(w => w.buffer === batch[0].packet).length, 1);
    assert.deepEqual(batch[0].cases, batch[3].cases);
  }
  assert.ok(h.buffers.every(b => b.destroyed)); assert.equal(h.destroyed, true);
  assert.equal(h.scopes, 0); assert.equal(h.listeners.size, 0); assert.equal(h.button.disabled, false);
  const phases = h.progress.map(value => JSON.parse(value)).filter(value => value.status === 'RUNNING').map(value => value.phase);
  assert.ok(phases.includes('Compiling reference pipeline'));
  assert.ok(phases.includes('Compiling candidate pipeline'));
  assert.ok(phases.includes('Scenario 1/2')); assert.ok(phases.includes('Scenario 2/2'));
});

test('32-lane dispatch rounds up for a partial second workgroup', async () => {
  const f = fixture();
  f.cases = Array.from({ length: 33 }, (_, i) => f.cases[i % 4].slice());
  f.labels = f.cases.map((_, x) => ({ fieldIndex: 0, x, y: 0, height: 2, direction: 'down', quantum: 1 }));
  const report = await host({ fixture: f }).run();
  assert.equal(report.status, 'PASS'); assert.equal(report.controlDifferences, 66);
});

test('queued fixture uses its declared disjoint 256-case regions and rejects unknown grids', async () => {
  const f = fixture();
  f.dispatchDivisors = [32, 256];
  f.cases = Array.from({ length: 257 }, (_, i) => f.cases[i % 4].slice());
  f.labels = f.cases.map((_, i) => i);
  const result = await host({ fixture: f }).run();
  assert.equal(result.status, 'PASS');
  assert.equal(result.scenarios[0].maxRootUlp, 0);
  assert.equal(result.scenarios[0].queryCountDifferences, 0);
  f.dispatchDivisors = [32, 64];
  assert.equal((await host({ fixture: f }).run()).status, 'FAIL');
});

test('timestamp work is opt-in, last-scenario-only and gated by repaired numeric success', async () => {
  const f = fixture(); f.timing = true; f.dispatchDivisors = [32, 256];
  const h = host({ fixture: f });
  assert.equal((await h.run()).status, 'PASS');
  assert.equal(h.timingCalls.length, 1);
  assert.deepEqual(Array.from(h.timingCalls[0].workgroups), [1, 1]);
  assert.equal(h.timingCalls[0].bindGroups[0].entries[2].resource.buffer,
    h.timingCalls[0].bindGroups[1].entries[2].resource.buffer);
  const bad = host({ fixture: f, queryMismatch: true });
  assert.equal((await bad.run()).status, 'FAIL'); assert.equal(bad.timingCalls.length, 0);
  const missing = host({ fixture: f, noTimestamp: true });
  assert.equal((await missing.run()).status, 'FAIL'); assert.equal(missing.timingCalls.length, 0);
});

test('original scalar cost is separate and never erases its strict numeric failure', async () => {
  const f = fixture(); f.timing = true; f.dispatchDivisors = [32, 256]; f.originalScalarSource = 'original';
  const h = host({ fixture: f, originalMismatch: true });
  const report = await h.run();
  assert.equal(report.status, 'FAIL');
  assert.equal(h.timingCalls.length, 2);
  assert.equal(h.timingCalls[1].pipelines[0].arm, 'original');
  assert.equal(h.timingCalls[1].pipelines[1].arm, 'candidate');
  assert.equal(report.scenarios.at(-1).originalScalar.strictStatus, 'FAIL');
  assert.equal(report.scenarios.at(-1).originalScalar.differences, 4);
  assert.ok(report.failureCount > 0);
});

test('explicit nonidentical cost study retains FAIL and still rejects invalid GPU outputs', async () => {
  const f = fixture(); f.timing = true; f.timeDespiteBitDifferences = true;
  const h = host({ fixture: f, queryMismatch: true });
  const result = await h.run();
  assert.equal(result.status, 'FAIL'); assert.ok(result.failureCount > 0);
  assert.equal(result.timingRequiresExactBits, false);
  assert.equal(h.timingCalls.length, 1);
  const invalid = host({ fixture: f, badSentinel: true });
  assert.equal((await invalid.run()).status, 'FAIL');
  assert.equal(invalid.timingCalls.length, 0);
});

test('labels accept bounded JSON and reject undefined or unsafe types', () => {
  const h = host();
  for (const expression of ['"label"', 'null', '{x: 1, direction: [0, -1, 0], flag: true}', '"x".repeat(2046)']) {
    assert.doesNotThrow(() => h.validateLabel(expression));
  }
  for (const expression of ['undefined', '{x: undefined}', '[undefined]', 'NaN', 'Infinity',
    '() => 1', '1n', 'new Date()', '"x".repeat(2047)', 'JSON.parse(\'{"__proto__":1}\')']) {
    assert.throws(() => h.validateLabel(expression), /Invalid labels/);
  }
});

test('query count mismatch and invalid sentinels fail with only first eight failures retained', async () => {
  for (const options of [{ queryMismatch: true }, { badSentinel: true }]) {
    const h = host(options), report = await h.run();
    assert.equal(report.status, 'FAIL'); assert.ok(report.failureCount > 8); assert.equal(report.failures.length, 8);
    assert.ok(h.buffers.every(b => b.destroyed)); assert.equal(h.destroyed, true);
  }
});

test('insensitive control, scoped errors and uncaptured errors cannot pass', async () => {
  for (const options of [{ noControl: true }, { scopeError: true }, { uncaptured: true }]) {
    const h = host(options), report = await h.run();
    assert.equal(report.status, 'FAIL'); assert.equal(h.scopes, 0); assert.equal(h.destroyed, true);
  }
});

test('root comparisons preserve signed-zero bits and repaired rows must match reference', async () => {
  for (const options of [{ signedZero: true }, { repairMismatch: true }]) {
    const report = await host(options).run();
    assert.equal(report.status, 'FAIL');
    assert.ok(report.repairDifferences > 0);
    assert.ok(report.failures.some(failure => failure.phase === 'repair'));
  }
});

test('finite results, nonnegative candidate counts and zero baseline advances are mandatory', async () => {
  for (const options of [{ nonfinite: true }, { negativeAdvance: true }, { baselineAdvance: true },
    { queryCount: 12.5 }, { queryCount: 1026 }, { advanceCount: 1.5 }, { advanceCount: 1025 }]) {
    const report = await host(options).run();
    assert.equal(report.status, 'FAIL');
    assert.ok(report.failures.some(failure => failure.reason === 'Invalid result/count/sentinel'));
  }
});

test('one extra initial-jump query is explicit and never hides contradiction or strict differences', async () => {
  const data = { ...fixture(), initialJumpProbe: true, maxQueryCount: 1026 };
  const report = await host({ fixture: data, queryCount: 1026, advanceCount: 1 }).run();
  assert.equal(report.invalidResults, 0); assert.equal(report.status, 'FAIL');
  assert.ok(report.scenarios.some(s => s.queryCountDifferences > 0));
  const contradiction = await host({ fixture: data, advanceCount: 1025 }).run();
  assert.ok(contradiction.invalidResults > 0); assert.equal(contradiction.status, 'FAIL');
  for (const changed of [{ ...fixture(), maxQueryCount: 1026 }, { ...data, maxQueryCount: 1027 }]) {
    const invalid = await host({ fixture: changed }).run();
    assert.equal(invalid.status, 'FAIL'); assert.match(invalid.errors.join(' '), /query count contract/);
  }
});

test('loop range counters decode bounded attempts/jumps without hiding contradictions or impossible metrics', async () => {
  const data = { ...fixture(), loopRangeProbe: true };
  const report = await host({ fixture: data, advanceCount: 33 }).run();
  assert.equal(report.status, 'PASS');
  assert.equal(report.scenarios[0].rangeLoop.jumps, 4);
  assert.equal(report.scenarios[0].rangeLoop.attempts, 8);
  assert.equal(report.scenarios[0].rangeLoop.maxAttempts, 2);
  for (const code of [1, 16 * 9, 1025, 16 + 2]) {
    const invalid = await host({ fixture: data, advanceCount: code }).run();
    assert.equal(invalid.status, 'FAIL'); assert.ok(invalid.invalidResults > 0);
  }
});

test('range rejection diagnostics preserve count causality and cannot be mixed with timing', async () => {
  const data = { ...fixture(), loopRangeProbe: true, loopRangeReasons: true };
  const report = await host({ fixture: data, advanceCount: 512 + 33 }).run();
  assert.equal(report.status, 'PASS');
  assert.equal(report.scenarios[0].rangeLoop.attempts, 8);
  assert.equal(report.scenarios[0].rangeLoop.rejectedCases.bandOnly, 4);
  for (const code of [33, 256, 768 + 16, 1025]) {
    const invalid = await host({ fixture: data, advanceCount: code }).run();
    assert.equal(invalid.status, 'FAIL'); assert.ok(invalid.invalidResults > 0);
  }
  const invalidTiming = await host({ fixture: { ...data, timing: true }, advanceCount: 512 + 33 }).run();
  assert.equal(invalidTiming.status, 'FAIL'); assert.match(invalidTiming.errors.join(' '), /reason diagnostic/);
});

test('shader compilation failure still closes scopes and destroys the device', async () => {
  const h = host({ compileError: true }), report = await h.run();
  assert.equal(report.status, 'FAIL'); assert.match(report.errors.join(' '), /shader rejected/);
  assert.equal(h.scopes, 0); assert.equal(h.destroyed, true); assert.equal(h.buffers.length, 0);
});

test('map timeout destroys all resources and releases manual run ownership', async () => {
  const h = host({ timeout: true }), report = await h.run();
  assert.equal(report.status, 'FAIL'); assert.match(report.errors.join(' '), /Readback map timeout/);
  assert.ok(h.buffers.every(b => b.destroyed)); assert.equal(h.destroyed, true); assert.equal(h.scopes, 0);
  assert.equal(h.button.disabled, false);
});

test('malformed fixtures are rejected before device acquisition or GPU allocation', async () => {
  for (const mutate of [f => { f.cases[0][3] = 0; }, f => { f.cases[0][0] = 1e100; },
    f => { f.scenarios[0].packet = [1]; }, f => { f.labels.pop(); }, f => { f.sources.push('extra'); }]) {
    const f = fixture(); mutate(f);
    const h = host({ fixture: f }), report = await h.run();
    assert.equal(report.status, 'FAIL'); assert.equal(h.requested, 0); assert.equal(h.buffers.length, 0);
  }
});

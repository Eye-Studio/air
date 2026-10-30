import test from 'node:test';
import assert from 'node:assert/strict';
import { timeReliefQueryPair } from '../tools/candidates/time-relief-query-pair.mjs';

// These constants only describe mock resource usage; no GPU is created.
globalThis.GPUBufferUsage = { QUERY_RESOLVE: 1, COPY_SRC: 2, MAP_READ: 4, COPY_DST: 8 };
globalThis.GPUMapMode = { READ: 1 };

function host(options = {}) {
  const resources = [], trials = [], progress = [], abortListeners = new Set(), dispatchLog = [[], []];
  let lose, maps = 0, unmaps = 0;
  const controller = new AbortController();
  const add = controller.signal.addEventListener.bind(controller.signal);
  const remove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = (type, listener, options) => { abortListeners.add(listener); add(type, listener, options); };
  controller.signal.removeEventListener = (type, listener) => { abortListeners.delete(listener); remove(type, listener); };
  const pipelines = [{ arm: 0 }, { arm: 1 }], bindGroups = [{ arm: 0 }, { arm: 1 }];
  const groupSets = pipelines.map(({ arm }) => Array.from({ length: 4 }, (_, index) => ({ arm, index })));
  const device = {
    features: new Set(options.noFeature ? [] : ['timestamp-query']),
    limits: { maxComputeWorkgroupsPerDimension: 65535 },
    lost: new Promise(resolve => { lose = resolve; }),
    createQuerySet(descriptor) {
      assert.deepEqual(descriptor, { type: 'timestamp', count: 4 });
      const query = { words: new BigUint64Array(4), destroy() { this.destroyed = true; } };
      resources.push(query); return query;
    },
    createBuffer({ size, usage }) {
      assert.equal(size, 32);
      const buffer = { data: new ArrayBuffer(size), usage, mapped: false,
        destroy() { this.destroyed = true; },
        async mapAsync(mode) {
          assert.equal(mode, GPUMapMode.READ); maps++;
          if (options.mapError) throw Error('map failed');
          if (options.abort) { controller.abort(Error('cancelled map')); return new Promise(() => {}); }
          if (options.lost) { lose({ message: 'mock loss' }); return new Promise(() => {}); }
          if (options.timeout) return new Promise(() => {});
          this.mapped = true;
        },
        getMappedRange() { assert.equal(this.mapped, true); if (options.rangeError) throw Error('range failed'); return this.data; },
        unmap() { this.mapped = false; unmaps++; new Uint8Array(this.data).fill(0); },
      };
      resources.push(buffer); return buffer;
    },
    createCommandEncoder() {
      const passes = [], operations = [];
      return {
        beginComputePass({ timestampWrites }) {
          let arm, dispatches = 0;
          const ts = timestampWrites;
          return {
            setPipeline(pipeline) { arm = pipeline.arm; },
            setBindGroup(index, group) {
              if (options.multiGroup) assert.equal(group, groupSets[arm][index]);
              else { assert.equal(index, 0); assert.equal(group, bindGroups[arm]); }
            },
            dispatchWorkgroups(...counts) {
              assert.deepEqual(counts, [arm === 0 ? 45 : 6]);
              dispatchLog[arm].push(counts[0]); dispatches++;
            },
            end() { assert.equal(dispatches, 8); assert.equal(ts.beginningOfPassWriteIndex, arm * 2);
              assert.equal(ts.endOfPassWriteIndex, arm * 2 + 1); passes.push({ arm, ts }); },
          };
        },
        resolveQuerySet(query, first, count, target, offset) {
          assert.equal(passes.length, 2, 'resolve only after both arms');
          assert.deepEqual([first, count, offset], [0, 4, 0]);
          operations.push(() => new BigUint64Array(target.data).set(query.words));
        },
        copyBufferToBuffer(from, a, to, b, size) {
          assert.deepEqual([a, b, size], [0, 0, 32]);
          operations.push(() => new Uint8Array(to.data).set(new Uint8Array(from.data)));
        },
        finish() { return () => {
          const trial = trials.length;
          trials.push(passes.map(pass => pass.arm));
          let clock = 1n;
          for (const { arm, ts } of passes) {
            const duration = trial < 4 ? 999000000n : BigInt(trial - 3) * BigInt(arm + 1) * 8000000n;
            ts.querySet.words[arm * 2] = clock;
            ts.querySet.words[arm * 2 + 1] = clock + duration;
            clock += duration + 1n;
          }
          const words = passes[0].ts.querySet.words;
          if (options.badTimestamps === 'zero') words[1] = words[0];
          if (options.badTimestamps === 'reverse') words[1] = 0n;
          if (options.badTimestamps === 'overlap') words[2] = words[1] - 1n;
          operations.forEach(operation => operation());
        }; },
      };
    },
    queue: { submit(commands) { assert.equal(commands.length, 1); commands[0](); } },
  };
  const args = { device, pipelines, bindGroups, workgroups: [45, 6], signal: controller.signal,
    onProgress(value) { progress.push(value); if (options.abortAfterProgress) controller.abort(Error('cancelled progress')); } };
  if (options.multiGroup) { delete args.bindGroups; args.groupSets = groupSets; }
  return { args, resources, trials, progress, abortListeners, controller, dispatchLog,
    get maps() { return maps; }, get unmaps() { return unmaps; } };
}

function cleaned(h) {
  assert.equal(h.resources.length, 3); assert.ok(h.resources.every(resource => resource.destroyed));
  assert.equal(h.abortListeners.size, 0);
}

test('actual helper alternates arms, excludes four warmups and converts batch nanoseconds to per-dispatch milliseconds', async () => {
  const h = host(), result = await timeReliefQueryPair(h.args);
  assert.equal(h.trials.length, 20); assert.equal(h.maps, 20); assert.equal(h.unmaps, 20);
  assert.deepEqual(h.dispatchLog[0], Array(160).fill(45));
  assert.deepEqual(h.dispatchLog[1], Array(160).fill(6));
  h.trials.forEach((arms, index) => assert.deepEqual(arms, index % 2 ? [1, 0] : [0, 1]));
  assert.deepEqual(result.order, h.trials.slice(4));
  assert.equal(result.batch, 8); assert.equal(result.samples, 16);
  assert.deepEqual(result.rawMs[0], Array.from({ length: 16 }, (_, i) => (i + 1) * 8));
  assert.deepEqual(result.rawMs[1], Array.from({ length: 16 }, (_, i) => (i + 1) * 16));
  assert.deepEqual(result.medianPerDispatchMs, [8.5, 17]);
  assert.equal(h.progress.filter(value => value.phase === 'warmup').length, 4);
  assert.equal(h.progress.filter(value => value.phase === 'measured').length, 16);
  assert.match(result.scope, /not frame time or FPS/); cleaned(h);
});
test('four-group actual replay binds every group while preserving the original ABBA timing method', async () => {
  const h = host({ multiGroup: true }), result = await timeReliefQueryPair(h.args);
  assert.deepEqual(result.medianPerDispatchMs, [8.5, 17]);
  assert.equal(h.dispatchLog[0].length, 160); assert.equal(h.dispatchLog[1].length, 160); cleaned(h);
});
test('multi-group timing rejects ambiguous, sparse or oversized bindings before allocations', async () => {
  for (const mutate of [a => { a.bindGroups = [{}, {}]; }, a => { a.groupSets = new Array(2); },
    a => { a.groupSets[0] = new Array(4); }, a => { a.groupSets[1].push({}); }]) {
    const h = host({ multiGroup: true }); mutate(h.args);
    await assert.rejects(timeReliefQueryPair(h.args)); assert.equal(h.resources.length, 0);
  }
});

test('missing timestamp feature and malformed inputs reject without allocations', async () => {
  for (const change of [args => { args.device.features.clear(); }, args => { args.pipelines = [args.pipelines[0]]; },
    args => { args.bindGroups = []; }, args => { args.workgroups = 0; }, args => { args.workgroups = [65536, 6]; },
    args => { args.workgroups = [45, 1.5]; }, args => { args.onProgress = true; },
    args => { args.pipelines = new Array(2); }, args => { args.workgroups = new Array(2); },
    args => { args.workgroups = 45; }, args => { args.workgroups = [45]; },
    args => { args.workgroups = [45, 6, 1]; }, args => { args.workgroups = [45, 0]; },
    args => { args.workgroups = ['45', 6]; }]) {
    const h = host(); change(h.args);
    await assert.rejects(timeReliefQueryPair(h.args)); assert.equal(h.resources.length, 0);
  }
});

test('zero, reversed and overlapping timestamps reject rather than falling back to wall clock', async () => {
  for (const badTimestamps of ['zero', 'reverse', 'overlap']) {
    const h = host({ badTimestamps });
    await assert.rejects(timeReliefQueryPair(h.args), /Invalid ordered timestamps/); cleaned(h);
    assert.equal(h.unmaps, 1);
  }
});

test('map rejection, signal abort and device loss all retire resources', async () => {
  for (const [options, message] of [[{ mapError: true }, /map failed/], [{ abort: true }, /cancelled map/],
    [{ lost: true }, /device lost/], [{ abortAfterProgress: true }, /cancelled progress/],
    [{ rangeError: true }, /range failed/]]) {
    const h = host(options);
    await assert.rejects(timeReliefQueryPair(h.args), message); cleaned(h);
    assert.equal(h.trials.length, 1);
    if (options.rangeError) assert.equal(h.unmaps, 1);
  }
  const h = host(); h.controller.abort(Error('already cancelled'));
  await assert.rejects(timeReliefQueryPair(h.args), /already cancelled/);
  assert.equal(h.resources.length, 0);
});

test('15-second map timer is bounded and cleared on success, abort and timeout', async () => {
  const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
  const timers = new Set();
  let shorten = false;
  globalThis.setTimeout = (callback, delay) => {
    assert.equal(delay, 15000);
    const timer = originalSet(callback, shorten ? 1 : delay); timers.add(timer); return timer;
  };
  globalThis.clearTimeout = timer => { timers.delete(timer); originalClear(timer); };
  try {
    for (const options of [{}, { abort: true }, { timeout: true }]) {
      shorten = !!options.timeout;
      const h = host(options);
      if (options.timeout) await assert.rejects(timeReliefQueryPair(h.args), /readback timeout/);
      else if (options.abort) await assert.rejects(timeReliefQueryPair(h.args), /cancelled map/);
      else await timeReliefQueryPair(h.args);
      assert.equal(timers.size, 0); cleaned(h);
    }
  } finally {
    for (const timer of timers) originalClear(timer);
    globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear;
  }
});

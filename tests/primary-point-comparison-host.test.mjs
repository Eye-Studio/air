import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('actual RHI request preflights dimensions without queuing an oversized capture', async () => {
  const method = source.match(/      requestPrimaryPointComparison\(\) \{[\s\S]*?\n      \},/)[0];
  let requests = 0, checks = 0;
  const context = { mutableRigidResources() {}, targets: { state: { targetWidth: 8192, targetHeight: 8192 } },
    proPipelines: { isCoreReady: () => true }, primarySeedComparison: {
      validateView(width, height) { checks++; assert.equal(width * height, 8192 ** 2); throw RangeError('budget'); },
      request() { requests++; return Promise.resolve(); },
    } };
  vm.runInNewContext('this.run = ({' + method + '}).requestPrimaryPointComparison;', context);
  await assert.rejects(context.run(), /budget/);
  assert.equal(checks, 1); assert.equal(requests, 0);
});

function host(partial, cleanupFailure = false) {
  const start = source.indexOf('afterPrimaryTrace: primarySeedComparison');
  const end = source.indexOf('\n            } : undefined,', start) + '\n            } : undefined'.length;
  assert.ok(start > 0 && end > start);
  const events = [], submitted = {}, fault = Error('diagnostic encoding failed');
  let failed = false;
  const context = { encoder: submitted, frame: {}, viewSlot: 0, viewWidth: 16, viewHeight: 16,
    uniformData: new Float32Array(124), primaryWater: false, refitPending: true, refitPublication: {},
    primarySeedComparison: {
      status: () => failed ? { state: 'error', pending: partial } : { state: 'requested', pending: true },
      encode() { failed = true; throw fault; }, abort(error) { assert.equal(error, fault); events.push('pair'); },
    },
    primarySeedResource: { getComparisonTarget: () => ({}), status: () => ({}) },
    targets: { getPrimaryReadbackTextures: () => ({}), state: { generation: 1 },
      abortAerialComparison() { events.push('aerial'); } },
    gpuTimer: { cancelActive() { events.push('timer'); } },
    characterPass: { abort(value) { assert.equal(value, submitted); events.push('character'); if (cleanupFailure) throw Error('cleanup rejected'); } },
    exposureMeter: { abort() { events.push('exposure'); } },
    refitPass: { abort() { events.push('refit'); } }, refitStatusMonitor: { abort() { events.push('monitor'); } },
    abortTransmissionSample() { events.push('transmission'); },
    finishPrimarySeedFrame() { events.push('seed'); },
    transmissionSampleEncoder: submitted, transmissionObserver: { encodeView() { events.push('observer'); } },
    requestTransmission() {}, console: { error() { events.push('cleanup-error'); } },
  };
  vm.runInNewContext('this.run = (' + source.slice(start + 'afterPrimaryTrace:'.length, end) + ');', context);
  return { context, events, fault };
}

test('pre-encode diagnostic failure rejects only the request and preserves rendering', () => {
  const h = host(false), before = h.context.encoder;
  h.context.run({ viewOffsetX: 0, targetWidth: 16, targetHeight: 16 });
  assert.equal(h.context.encoder, before); assert.notEqual(h.context.frame, null);
  assert.deepEqual(h.events, ['observer']);
});

for (const cleanupFailure of [false, true]) test('partial diagnostic encoding discards every frame owner even with cleanup failure=' + cleanupFailure, () => {
  const h = host(true, cleanupFailure);
  assert.throws(() => h.context.run({ viewOffsetX: 0, targetWidth: 16, targetHeight: 16 }), error => error === h.fault);
  assert.equal(h.context.encoder, null); assert.equal(h.context.frame, null);
  assert.equal(h.context.refitPending, false); assert.equal(h.context.refitPublication, null);
  assert.deepEqual(h.events, ['timer', 'character', ...(cleanupFailure ? ['cleanup-error'] : []),
    'exposure', 'refit', 'monitor', 'transmission', 'aerial', 'seed', 'pair']);
});

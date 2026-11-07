import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeContinuousBodyQueries as analyze } from '../tools/body-query-continuous-readback.mjs';
import { coreGridPoison } from '../tools/relief-core-grid-cases.mjs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

function fixture(durations = Array(64).fill(1000000n), { gap = 0n, origin = 1800000000000000000n } = {}) {
  const expected = Buffer.alloc(12); [-1, 42, -0].forEach((v, i) => expected.writeFloatLE(v, i * 4));
  const outputs = Array.from({ length: 64 }, () => Buffer.concat([expected, coreGridPoison(16)]));
  const timing = Buffer.alloc(1024); let at = origin;
  durations.forEach((duration, i) => {
    timing.writeBigUInt64LE(at, i * 16); at += duration;
    timing.writeBigUInt64LE(at, i * 16 + 8); at += gap;
  });
  return { expected, outputs, timing, hostQueueFenceMs: 1000 };
}

test('stable continuous workload validates all raw roots/tails and exact integer timestamp deltas', () => {
  const input = fixture(), before = input.timing.toString('hex'), report = analyze(input);
  assert.equal(report.exactRoots, true); assert.equal(report.count, 3); assert.equal(report.repeats, 64);
  assert.equal(report.aggregateGpuMs, 64); assert.equal(report.timestampSpanGpuMs, 64);
  assert.equal(report.earlyMedianMs, 1); assert.equal(report.lateMedianMs, 1);
  assert.equal(report.relativeDrift, 0); assert.equal(report.p05, 1); assert.equal(report.p95, 1);
  assert.equal(report.unmeasurableCount, 0); assert.equal(report.measurementStable, true);
  assert.deepEqual(report.rows, Array.from({ length: 64 }, (_, index) => ({ index, gpuMs: 1, measurable: true })));
  assert.equal(report.performanceAccepted, false); assert.equal(report.ordinaryAccepted, false);
  assert.match(report.scope, /one retained tile/); assert.match(report.scope, /not frame\/FPS/);
  assert.equal(Object.keys(report).some(key => /ratio|ranking|slowest|speedup/i.test(key)), false);
  assert.equal(input.timing.toString('hex'), before);
});

test('early/late drift and interior jitter independently disable stability', () => {
  const drift = analyze(fixture([...Array(32).fill(1000000n), ...Array(32).fill(2000000n)]));
  assert.equal(drift.earlyMedianMs, 1); assert.equal(drift.lateMedianMs, 2);
  assert.ok(drift.relativeDrift > .05); assert.equal(drift.measurementStable, false);
  const durations = Array(64).fill(1000000n); durations.fill(2000000n, 24, 40);
  const jitter = analyze(fixture(durations));
  assert.equal(jitter.relativeDrift, 0); assert.equal(jitter.p05, 1); assert.equal(jitter.p95, 2);
  assert.equal(jitter.measurementStable, false);
  // Exactly5% relative median drift: 2*(41-39)/(41+39)=.05.
  const boundary = analyze({ ...fixture([...Array(32).fill(39000000n), ...Array(32).fill(41000000n)]), hostQueueFenceMs: 5000 });
  assert.equal(boundary.relativeDrift, .05); assert.equal(boundary.measurementStable, true);
  const tooFar = analyze({ ...fixture([...Array(32).fill(39000000n), ...Array(32).fill(41000001n)]), hostQueueFenceMs: 5000 });
  assert.equal(tooFar.measurementStable, false);
});

test('zero durations remain null, do not become fake zero-cost samples or stable measurements', () => {
  const durations = Array(64).fill(1000000n); durations[30] = 0n;
  const report = analyze(fixture(durations));
  assert.equal(report.unmeasurableCount, 1); assert.equal(report.aggregateGpuMs, 63);
  assert.deepEqual(report.rows[30], { index: 30, gpuMs: null, measurable: false });
  assert.equal(report.measurementStable, false);
  durations[0] = 0n;
  const missingEarly = analyze(fixture(durations)); assert.equal(missingEarly.earlyMedianMs, null); assert.equal(missingEarly.relativeDrift, null);
  assert.throws(() => analyze(fixture(Array(64).fill(0n))));
  assert.throws(() => analyze(fixture(Array(64).fill(0n), { gap: 1000n })));
});

test('host fence comparison has no tolerance and includes the GPU span between dispatches', () => {
  const input = fixture(); input.hostQueueFenceMs = 64;
  assert.equal(analyze(input).hostConsistency, true);
  input.hostQueueFenceMs = 64 - Number.EPSILON * 64;
  const bad = analyze(input); assert.equal(bad.hostConsistency, false); assert.equal(bad.measurementStable, false);
  const gaps = fixture(undefined, { gap: 1000000n }); gaps.hostQueueFenceMs = 100;
  const report = analyze(gaps);
  assert.equal(report.aggregateGpuMs, 64); assert.equal(report.timestampSpanGpuMs, 127);
  assert.equal(report.hostConsistency, false); assert.equal(report.measurementStable, false);
});

test('root bit identity, poison, exact64 buffers and dense/nonshared ownership reject mutations', () => {
  for (const edit of [x => { x.outputs[63].writeFloatLE(43, 4); }, x => { x.outputs[0].writeFloatLE(0, 8); },
    x => { x.outputs[0].writeUInt32LE(0, 12); }, x => { x.outputs.pop(); }, x => { x.outputs.push(x.outputs[0]); },
    x => { delete x.outputs[10]; }, x => { x.outputs[0] = x.outputs[0].subarray(0, -4); },
    x => { x.outputs[0] = Buffer.from(new SharedArrayBuffer(28)); },
    x => { x.expected = Buffer.from(new SharedArrayBuffer(12)); }, x => { x.timing = Buffer.from(new SharedArrayBuffer(1024)); },
    x => { x.expected.writeFloatLE(NaN, 0); }, x => { x.expected.writeFloatLE(Infinity, 0); }, x => { x.expected.writeFloatLE(-2, 0); }]) {
    const input = fixture(); edit(input); assert.throws(() => analyze(input));
  }
});

test('timestamp order, aggregate caps, host bounds and root count extents reject malformed inputs', () => {
  const backwards = fixture(); backwards.timing.writeBigUInt64LE(0n, 8); assert.throws(() => analyze(backwards));
  const overlap = fixture(); overlap.timing.writeBigUInt64LE(0n, 16); assert.throws(() => analyze(overlap));
  assert.throws(() => analyze(fixture([120000000001n, ...Array(63).fill(0n)])));
  assert.throws(() => analyze(fixture(Array(64).fill(2000000000n))));
  assert.throws(() => analyze(fixture(undefined, { gap: 2000000000n })));
  for (const hostQueueFenceMs of [0, -1, NaN, Infinity, 120001, '100']) assert.throws(() => analyze({ ...fixture(), hostQueueFenceMs }));
  for (const expected of [Buffer.alloc(0), Buffer.alloc(3), Buffer.alloc(65537 * 4)]) assert.throws(() => analyze({ ...fixture(), expected }));
  for (const timing of [Buffer.alloc(0), Buffer.alloc(1023), Buffer.alloc(1040)]) assert.throws(() => analyze({ ...fixture(), timing }));
  // Both permitted count endpoints, without allocating64large independent fixtures.
  for (const count of [1, 65536]) {
    const expected = Buffer.alloc(count * 4), output = Buffer.concat([expected, coreGridPoison(16)]);
    const result = analyze({ ...fixture(), expected, outputs: Array(64).fill(output) });
    assert.equal(result.count, count); assert.equal(result.exactRoots, true);
  }
});

test('retained hardware continuous workload has64 exact outputs,33 unresolved intervals and no timing acceptance', () => {
  const root=new URL('../docs/evidence/body-query-continuous-20261107/',import.meta.url);
  const index=JSON.parse(readFileSync(new URL('index.json',root)));
  const sha=b=>createHash('sha256').update(b).digest('hex'),cache=new Map();
  const get=name=>{
    const a=index.artifacts[name];assert.ok(a);assert.match(a.path,/^blobs\/[a-f0-9]{64}\.gz$/);
    if(!cache.has(a.path))cache.set(a.path,gunzipSync(readFileSync(new URL(a.path,root)),{maxOutputLength:4*1024*1024}));
    const b=cache.get(a.path);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);return b;
  };
  const raw=get('report.json');assert.equal(sha(raw),'7c16a4ad204ab415bcb1ac77ee02ef7ad9eb71eea21e916ee9c94d11bc4713b5');
  const r=JSON.parse(raw);assert.equal(r.ok,true);assert.deepEqual(r.errors,[]);assert.deepEqual(r.cleanupErrors,[]);
  assert.equal(r.continuous,true);assert.equal(r.singleWorkloadSubmission,true);
  for(const a of r.artifacts){const b=get(a.name);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);}
  const phases=JSON.parse(get('host-phases.json'));assert.equal(phases.length,1);assert.equal(phases[0].name,'continuous-64');
  const passes=JSON.parse(get('passes.json'));assert.equal(passes.length,64);
  passes.forEach((p,i)=>assert.deepEqual(p,{name:'repeat-'+i,stage:'direct',output:'repeat-'+i,first:0,count:11463}));
  const timing=get('timestamps.bin');
  for(let i=0;i<128;i++)assert.equal(timing.readBigUInt64LE(i*8)&65535n,0n);
  const result=analyze({expected:get('expected.bin'),outputs:passes.map(p=>get(p.output+'-roots.bin')),timing,hostQueueFenceMs:phases[0].queueFenceMs});
  assert.deepEqual(result,r.analysis);assert.equal(result.count,11463);assert.equal(result.unmeasurableCount,33);
  assert.equal(result.aggregateGpuMs,23.855104);assert.equal(result.timestampSpanGpuMs,23.92064);
  assert.equal(result.hostConsistency,true);assert.equal(result.measurementStable,false);
  assert.equal(result.earlyMedianMs,null);assert.equal(result.lateMedianMs,null);
  const zero=get('zero-roots.bin'),omitted=get('omitted-roots.bin');
  for(let i=0;i<11463;i++)assert.equal(zero.readFloatLE(i*4),-1);
  assert.ok(zero.subarray(11463*4).equals(coreGridPoison(16)));assert.ok(omitted.equals(coreGridPoison(omitted.length)));
  const observer=JSON.parse(get('clock-observations.json'));assert.equal(observer.closeObserved,true);
  assert.equal(observer.timedOut,false);assert.equal(observer.settingsModified,false);assert.deepEqual(observer.errors,[]);
  assert.equal(r.performanceAccepted,false);assert.equal(r.ordinaryAccepted,false);
});

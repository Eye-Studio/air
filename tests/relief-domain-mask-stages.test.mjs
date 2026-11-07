import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefDomainCacheConsumer } from '../tools/relief-domain-cache-consumer.mjs';
import { buildReliefDomainMaskStages as build } from '../tools/relief-domain-mask-stages.mjs';

const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
const reference = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/relief-frame-uniform-20261106/stages.json.gz', import.meta.url)),
  { maxOutputLength: 1024 * 1024 })).root;
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const { fast, fallback } = build(reference, selector);

test('fast omits canonical recovery entirely; fallback retains byte-exact canonical root except its counter', () => {
  assert.doesNotMatch(selector.maskStageComments(fast.code), /\bqaCacheCanonicalDistance\b|\bqaCacheRecovery\b|@binding\(8\)/);
  const consumer = buildReliefDomainCacheConsumer(reference, selector);
  assert.equal(fn(fast.code, 'qaCacheTryDistance'), fn(consumer.code, 'qaCacheTryDistance'));
  const restored = fn(fallback.code, 'intersectGlobalReliefDistance')
    .replace('\n    if (qaMaskRecoveryAvailable) { qaMaskRecovery[qaMaskFallbackId].y += 1u; }', '');
  assert.equal(restored, fn(reference.code, 'intersectGlobalReliefDistance'));
  for (const name of names(reference.code)) if (!['bodyQueryMain', 'intersectGlobalReliefDistance'].includes(name)) {
    assert.equal(fn(fast.code, name), fn(reference.code, name), name);
    assert.equal(fn(fallback.code, name), fn(reference.code, name), name);
  }
});

test('fast defers the entire query on hits/exhaustion and publishes results before completion', () => {
  assert.equal(fn(fast.code, 'intersectGlobalReliefDistance'), `fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let attempt = qaCacheTryDistance(ro, rd, minT, maxT);
  if (attempt.y > 0.5 && attempt.x < 0.0) { return attempt.x; }
  qaCacheDeferred = true;
  return -1.0;
}`);
  const entry = fn(fast.code, 'bodyQueryMain');
  const reset = entry.indexOf('qaCacheDeferred = false;'), call = entry.indexOf('intersectGravityBody(query.origin, query.direction)');
  const write = entry.indexOf('if (!qaCacheDeferred) { bodyQueryResults[gid.x] = qaMaskResult; }');
  const complete = entry.indexOf('qaMaskCompletions[gid.x] =');
  assert.ok(reset >= 0 && reset < call && call < write && write < complete);
  assert.equal(entry.match(/intersectGravityBody\(/g).length, 1);
  assert.ok(entry.includes('gid.x, select(1u, 0u, qaCacheDeferred)'));
  assert.ok(entry.includes('qaCacheCounters = gid.x < arrayLength(&qaCacheStats);'));
  assert.ok(entry.includes('if (!qaMaskAdmissionValid(count) || arrayLength(&qaMaskCompletions) < count) { return; }'));
});

test('fallback zeros recovery before testing completion; missing/stale/invalid results lead to canonical call', () => {
  const entry = fn(fallback.code, 'bodyQueryMain');
  assert.ok(entry.includes('if (gid.x >= count) { return; }'));
  const zero = entry.indexOf('qaMaskRecovery[gid.x] = vec4u(0u)'), completion = entry.indexOf('let completion =');
  const calls = entry.indexOf('qaMaskRecovery[gid.x].x = 1u'), canonical = entry.indexOf('bodyQueryResults[gid.x] = intersectGravityBody');
  assert.ok(zero >= 0 && zero < completion && completion < calls && calls < canonical);
  assert.equal(entry.match(/intersectGravityBody\(/g).length, 1);
  for (const text of ['qaMaskAdmissionValid(count) && arrayLength(&qaMaskCompletions) >= count',
    'completion.x == qaDomainAdmission.frameTag', 'completion.y == qaDomainAdmission.sourceTag',
    'completion.z == gid.x', 'completion.w == 1u && finite && (existing == -1.0 || existing >= 0.0)',
    '(bitcast<u32>(existing) & 0x7f800000u) != 0x7f800000u']) assert.ok(entry.includes(text), text);
  const admission = fn(fallback.code, 'qaMaskAdmissionValid');
  for (const text of ['frameTag != 0u', 'sourceTag != 0u', 'count > 0u', 'queryCount == count']) assert.ok(admission.includes(text));
  assert.doesNotMatch(selector.maskStageComments(fallback.code), /\bqaDomainHeaders\b|\bqaCacheRecords\b|\bqaCacheTryDistance\b/);
});

test('both group layouts match split ownership and do not mutate caller data', () => {
  assert.deepEqual(fast.bindGroups[3].entries.map(e => [e.binding, e.buffer.type, e.buffer.minBindingSize]), [
    [0, 'read-only-storage', 32], [1, 'storage', 4], [6, 'read-only-storage', 32], [7, 'storage', 16],
    [9, 'read-only-storage', 64], [10, 'uniform', 16], [12, 'storage', 16],
  ]);
  assert.deepEqual(fallback.bindGroups[3].entries.map(e => [e.binding, e.buffer.type, e.buffer.minBindingSize]), [
    [0, 'read-only-storage', 32], [1, 'storage', 4], [8, 'storage', 16], [10, 'uniform', 16], [12, 'read-only-storage', 16],
  ]);
  for (const stage of [fast, fallback]) {
    assert.deepEqual(stage.bindGroups.slice(0, 3), reference.bindGroups.slice(0, 3));
    assert.equal(stage.manifest.qaOnly, true); assert.equal(stage.manifest.immutableQuerySourceFrameBundleRequired, true);
    for (const [key, value] of Object.entries(stage.manifest)) if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(value, false);
  }
  const before = structuredClone(reference), result = build(reference, selector);
  result.fast.bindGroups[3].entries[0].visibility = 0; result.fallback.bindGroups[3].entries[0].visibility = 1;
  result.fast.manifest.cacheABI.recordStride = 0;
  assert.deepEqual(reference, before);
});

test('completion trust contract rejects omission, stale tags, deferred status, poison and invalid existing roots', () => {
  // Independent branch truth table, not execution of the WGSL stage.
  const trust = (tags, value, a = [1, 1, 12], count = 12, capacity = 16, id = 3) =>
    a[0] !== 0 && a[1] !== 0 && count > 0 && count <= 65536 && a[2] === count && capacity >= count
    && tags[0] === a[0] && tags[1] === a[1] && tags[2] === id && tags[3] === 1
    && Number.isFinite(value) && (value === -1 || value >= 0);
  for (const value of [-1, 0, 1, 6000]) assert.equal(trust([1, 1, 3, 1], value), true);
  for (const tags of [[0, 0, 0, 0], [2, 1, 3, 1], [1, 2, 3, 1], [1, 1, 4, 1], [1, 1, 3, 0], Array(4).fill(0x7fc0a111)]) assert.equal(trust(tags, -1), false);
  for (const value of [NaN, Infinity, -Infinity, -2]) assert.equal(trust([1, 1, 3, 1], value), false);
  assert.equal(trust([1, 1, 3, 1], -1, [0, 1, 12]), false);
  assert.equal(trust([1, 1, 3, 1], -1, [1, 1, 11]), false);
  assert.equal(trust([1, 1, 3, 1], -1, [1, 1, 12], 12, 11), false);
});

test('source/layout/selector drift and ordinary options fail closed', () => {
  assert.throws(() => build({ ...reference, code: reference.code + '\n' }, selector), /source drift/);
  const bad = structuredClone(reference); bad.bindGroups[3].entries.push({ binding: 12 });
  assert.throws(() => build(bad, selector), /layout/);
  assert.throws(() => build(reference, selector, {}), /no options/);
  for (const change of [r => ({ ...r, start: r.start + 1 }), r => ({ ...r, text: r.text + ' ' })]) {
    assert.throws(() => build(reference, { ...selector, functionRange(code, name) { return change(selector.functionRange(code, name)); } }), /range drift/);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { RELIEF_DOMAIN_CACHE_ABI as ABI, reliefDomainCacheTypesWGSL } from '../tools/relief-domain-cache-abi.mjs';
import { buildReliefDomainCacheConsumer as build } from '../tools/relief-domain-cache-consumer.mjs';

const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
const reference = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/relief-frame-uniform-20261106/stages.json.gz', import.meta.url)),
  { maxOutputLength: 1024 * 1024 })).root;
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const candidate = build(reference, selector);
const loop = '  for (var i = 0; i < stepLimit; i = i + 1) {';

test('fixed source, exact shared ABI and detached caller layouts', () => {
  assert.equal(createHash('sha256').update(reference.code).digest('hex'), '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc');
  const before = structuredClone(reference), output = build(reference, selector);
  assert.deepEqual(reference, before); assert.deepEqual(output.bindGroups.slice(0, 3), reference.bindGroups.slice(0, 3));
  assert.deepEqual(output.bindGroups[3].entries, [...reference.bindGroups[3].entries,
    ...[[6, 'read-only-storage', 32], [7, 'storage', 16], [8, 'storage', 16], [9, 'read-only-storage', 64], [10, 'uniform', 16]]
      .map(([binding, type, minBindingSize]) => ({ binding, visibility: 4, buffer: { type, minBindingSize } }))]);
  assert.ok(output.code.includes(reliefDomainCacheTypesWGSL)); assert.deepEqual(output.manifest.cacheABI, ABI);
  output.bindGroups[3].entries[0].visibility = 0; output.manifest.cacheABI.recordStride = 0;
  assert.deepEqual(reference, before);
});

test('all original non-entry functions are unchanged; recovery body is byte-exact except its counter', () => {
  for (const name of names(reference.code)) if (!['bodyQueryMain', 'intersectGlobalReliefDistance'].includes(name)) {
    assert.equal(fn(candidate.code, name), fn(reference.code, name), name);
  }
  const canonical = fn(candidate.code, 'qaCacheCanonicalDistance').replace('fn qaCacheCanonicalDistance(', 'fn intersectGlobalReliefDistance(')
    .replace('\n    if (qaCacheCounters) { qaCacheRecovery[qaCacheId].y += 1u; }', '');
  assert.equal(canonical, fn(reference.code, 'intersectGlobalReliefDistance'));
  let fast = fn(candidate.code, 'qaCacheTryDistance');
  const begin = fast.indexOf(loop) + loop.length, end = fast.indexOf('\n    var rate', begin);
  assert.ok(begin > loop.length && end > begin);
  fast = (fast.slice(0, begin) + fast.slice(end)).replace('fn qaCacheTryDistance(', 'fn intersectGlobalReliefDistance(').replace('-> vec2f {', '-> f32 {');
  for (const value of ['miss', 't', 'tNext', 'tHit']) fast = fast.replaceAll(`return vec2f(${value},${value === 'miss' ? '1.0' : '0.0'});`, `return ${value};`);
  fast = fast.replaceAll('return vec2f(miss,0.0);', 'return miss;');
  assert.equal(fast, fn(reference.code, 'intersectGlobalReliefDistance'));
  assert.ok(fn(candidate.code, 'qaCacheTryDistance').endsWith('  return vec2f(miss,0.0);\n}'));
  assert.ok(fn(candidate.code, 'intersectGlobalReliefDistance').includes('if (attempt.y > 0.5 && attempt.x < 0.0) { return attempt.x; }'));
});

test('original query tail and result write remain exact; diagnostics cannot turn metadata failure into miss', () => {
  const entry = fn(candidate.code, 'bodyQueryMain');
  assert.ok(entry.includes('let count = min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults));\n  if (gid.x >= count) { return; }'));
  assert.ok(entry.indexOf('let query =') < entry.indexOf('qaCacheHeaderValid(query.origin, query.direction, count)'));
  assert.ok(entry.includes('qaCacheEnabled = false;'));
  assert.equal(entry.match(/\breturn;/g).length, 1);
  assert.ok(entry.includes('bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);'));
  assert.ok(entry.includes('gid.x < arrayLength(&qaCacheStats) && gid.x < arrayLength(&qaCacheRecovery)'));
  assert.doesNotMatch(candidate.code, /\b(?:qaDAdd|qaDDot|qaDSqrt|qaRadialDomain|qaInlineWorldDomain|qaInlineSourceRectangle)\b/);
});

test('header admission/capacity checks precede load and require exact query bits and immutable bundle tags', () => {
  const header = fn(candidate.code, 'qaCacheHeaderValid');
  assert.ok(header.indexOf('arrayLength(&qaDomainHeaders) < a.queryCount') < header.indexOf('let h = qaDomainHeaders[qaCacheId]'));
  for (const text of ['a.frameTag == 0u', 'a.sourceTag == 0u', 'a.queryCount != queryCount', 'a.slotsPerQuery > 128u',
    'arrayLength(&qaCacheRecords) / a.slotsPerQuery < a.queryCount', 'h.tags.z != qaCacheId', 'h.tags.w != 1u',
    'bitcast<vec3u>(h.origin.xyz) != bitcast<vec3u>(ro)', 'bitcast<vec3u>(h.direction.xyz) != bitcast<vec3u>(rd)',
    'h.lattice.w != floor(h.lattice.w)', 'h.lattice.w > f32(a.slotsPerQuery)', 'h.lattice.z <= h.lattice.x',
    '!qaCacheNormalOrZero(h.lattice.x)', '!qaCacheNormalOrZero(h.lattice.y)', '!qaCacheNormalOrZero(h.lattice.z)']) assert.ok(header.includes(text), text);
  const find = fn(candidate.code, 'qaCacheFind');
  assert.ok(find.indexOf('index < 0 || index >= i32(count)') < find.indexOf('let r = qaCacheRecords['));
  for (const text of ['floor((t - h.lattice.x) / h.lattice.y)', 'var delta = -1; delta <= 1; delta++',
    'r.tags.x != qaDomainAdmission.frameTag', 'r.tags.y != qaDomainAdmission.sourceTag', 'r.tags.z != qaCacheId',
    'r.tags.w != 1u', '!qaCacheFinite4(v)', 'v.x < h.lattice.x', 'v.y > h.lattice.z', 'v.x >= v.y',
    'v.z > v.w', 't >= v.x && t < v.y', '!qaCacheNormalOrZero(t)',
    '!qaCacheNormalOrZero(v.x)', '!qaCacheNormalOrZero(v.y)']) assert.ok(find.includes(text), text);
});

test('skip proof uses actual cache membership, clipped end tolerance and canonical endpoint guard', () => {
  const fast = fn(candidate.code, 'qaCacheTryDistance');
  for (const text of ['!retryConservative', 'let cached = qaCacheFind(t);', 'let end = min(cached.intervalField.y, tExit);',
    'end > t && cached.intervalField.z > max(0.05, abs(end) * 1e-6)',
    'let endTrace = globalReliefTraceSample(ro + rd * end, rd, tangentSpeed);',
    'if (endTrace.x > max(0.05, abs(end) * 1e-6))', 'qaCacheStats[qaCacheId].y += 1u;',
    'if (end >= tExit) { return vec2f(miss,1.0); }', 't = end; f = endTrace.x; trace = endTrace;',
    'qaCacheStats[qaCacheId].z += 1u;']) assert.ok(fast.includes(text), text);
  assert.equal(fast.match(/qaCacheStats\[qaCacheId\]\.x \+= 1u/g).length, 1);
  assert.equal(fast.match(/qaCacheStats\[qaCacheId\]\.y \+= 1u/g).length, 1);
  assert.equal(fast.match(/qaCacheStats\[qaCacheId\]\.z \+= 1u/g).length, 1);
  assert.equal(candidate.manifest.recoverHits, true); assert.equal(candidate.manifest.cpuPerRayBounds, false);
  for (const [key, value] of Object.entries(candidate.manifest)) if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(value, false);
});

test('independent membership cases retain half-open endpoints and reject stale/poison records despite hints', () => {
  // Contract examples only, not WGSL execution or a field-proof oracle.
  const admission = { frame: 1, source: 1, ray: 0 };
  const records = Array.from({ length: 4 }, (_, i) => ({ interval: [i, i + 1], field: [2, 3], tags: [1, 1, 0, 1] }));
  const lookup = (t, hint, rows = records) => {
    for (let delta = -1; delta <= 1; delta++) {
      const i = hint + delta;
      if (i < 0 || i >= rows.length) continue;
      const r = rows[i];
      if (r.tags[0] !== admission.frame || r.tags[1] !== admission.source || r.tags[2] !== admission.ray || r.tags[3] !== 1
        || ![...r.interval, ...r.field].every(Number.isFinite) || r.interval[0] >= r.interval[1] || r.field[0] > r.field[1]) continue;
      if (t >= r.interval[0] && t < r.interval[1]) return i;
    }
    return null;
  };
  assert.equal(lookup(1.5, 2), 1); assert.equal(lookup(1.5, 0), 1);
  assert.equal(lookup(2, 2), 2); assert.equal(lookup(4, 4), null);
  for (const edit of [r => { r.tags[0] = 2; }, r => { r.tags[1] = 2; }, r => { r.tags[2] = 1; },
    r => { r.tags[3] = 0; }, r => { r.interval[0] = NaN; }, r => { r.interval = [0, 0]; }, r => { r.field = [3, 2]; }]) {
    const rows = structuredClone(records); edit(rows[2]); assert.equal(lookup(2, 2, rows), null);
  }
});

test('source, namespace, binding, layout and selector mutants fail closed', () => {
  assert.throws(() => build({ ...reference, code: reference.code.replace('let stepLimit = 1024;', 'let stepLimit = 1023;') }, selector), /source drift/);
  assert.throws(() => build({ ...reference, code: reference.code + '\nvar<private> qaCacheId: u32;' }, selector), /collision/);
  for (const binding of [6, 7, 8, 9, 10]) {
    const stage = structuredClone(reference); stage.bindGroups[3].entries.push({ binding });
    assert.throws(() => build(stage, selector), /collision/);
  }
  for (const edit of [s => { s.bindGroups[3].entries[0].buffer.type = 'storage'; },
    s => { s.bindGroups[3].entries[1].visibility = 0; }, s => { s.bindGroups[3].entries[0].buffer.hasDynamicOffset = true; }]) {
    const stage = structuredClone(reference); edit(stage); assert.throws(() => build(stage, selector), /layout/);
  }
  for (const change of [r => ({ ...r, start: r.start + 1 }), r => ({ ...r, text: r.text + ' ' })]) {
    assert.throws(() => build(reference, { ...selector, functionRange(code, name) { return change(selector.functionRange(code, name)); } }), /range drift/);
  }
  assert.throws(() => build(reference, selector, {})); assert.throws(() => build(candidate, selector), /collision/);
});

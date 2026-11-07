import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryRangeStage as build } from '../tools/body-query-profile-stage.mjs';

const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
const reference = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/relief-frame-uniform-20261106/stages.json.gz', import.meta.url)),
  { maxOutputLength: 1024 * 1024 })).root;
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const candidate = build(reference, selector);

test('fixed source pin and exact whole-source reversibility except entry and uniform declaration', () => {
  assert.equal(createHash('sha256').update(reference.code).digest('hex'), '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc');
  assert.deepEqual(names(candidate.code), names(reference.code));
  for (const name of names(reference.code)) if (name !== 'bodyQueryMain') assert.equal(fn(candidate.code, name), fn(reference.code, name), name);
  const restored = candidate.code.replace(fn(candidate.code, 'bodyQueryMain'), fn(reference.code, 'bodyQueryMain'));
  assert.equal(restored.slice(0, restored.indexOf('\nstruct QaBodyRange')), reference.code);
  assert.equal(restored.slice(restored.indexOf('\nstruct QaBodyRange')), `
struct QaBodyRange { first: u32, count: u32, total: u32, reserved: u32, }
@group(3) @binding(2) var<uniform> qaBodyRange: QaBodyRange;
`);
  assert.equal((candidate.code.match(/@compute @workgroup_size\(64, 1, 1\)/g) ?? []).length, 1);
});

test('16B binding ABI and profiling-only metadata are detached from caller', () => {
  const before = structuredClone(reference), stage = build(reference, selector);
  assert.deepEqual(stage.bindGroups.slice(0, 3), reference.bindGroups.slice(0, 3));
  assert.deepEqual(stage.bindGroups[3].entries, [...reference.bindGroups[3].entries,
    { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } }]);
  assert.equal(stage.entryPoint, 'bodyQueryMain');
  assert.equal(stage.manifest.profilingOnly, true); assert.equal(stage.manifest.rangeBytes, 16);
  assert.deepEqual(stage.manifest.rangeFields, ['first', 'count', 'total', 'reserved']);
  assert.equal(stage.manifest.rangeBinding, 2); assert.equal(stage.manifest.cpuPerRayBounds, false);
  for (const [key, value] of Object.entries(stage.manifest)) if (/Accepted$/.test(key)) assert.equal(value, false);
  stage.bindGroups[0].entries.length = 0; stage.manifest.rangeFields[0] = 'bad';
  assert.deepEqual(reference, before);
});

test('entry guards subtraction and addition in order, and uses global id for both reads and writes', () => {
  const entry = fn(candidate.code, 'bodyQueryMain');
  const first = entry.indexOf('if (qaBodyRange.first > total)'), count = entry.indexOf('if (qaBodyRange.count > total - qaBodyRange.first)');
  const gid = entry.indexOf('if (gid.x >= qaBodyRange.count)'), add = entry.indexOf('let id = qaBodyRange.first + gid.x;');
  assert.ok(first >= 0 && first < count && count < gid && gid < add);
  assert.ok(entry.includes('min(qaBodyRange.total, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults)))'));
  assert.ok(entry.includes('if (qaBodyRange.reserved != 0u) { return; }'));
  assert.ok(entry.includes('let query = bodyQueries[id];'));
  assert.ok(entry.includes('bodyQueryResults[id] = intersectGravityBody(query.origin, query.direction);'));
  assert.equal(entry.match(/intersectGravityBody\(/g).length, 1);
  assert.doesNotMatch(entry, /bodyQueries\[gid.x\]|bodyQueryResults\[gid.x\]/);
});

test('independent unsigned range cases cover full fixture, 512 batches, tails and overflow boundaries', () => {
  // Integer contract oracle only, not WGSL execution.
  const select = ({ first, count, total, reserved = 0 }, inputs, outputs, gid) => {
    const end = Math.min(total, inputs, outputs);
    if (reserved !== 0 || first > end || count > end - first || gid >= count) return null;
    return first + gid;
  };
  assert.equal(select({ first: 0, count: 11463, total: 11463 }, 11463, 11467, 11462), 11462);
  assert.equal(select({ first: 0, count: 11463, total: 11463 }, 11463, 11467, 11463), null);
  const seen = [];
  for (let first = 0; first < 11463; first += 512) {
    const count = Math.min(512, 11463 - first);
    for (let gid = 0; gid < 512; gid++) { const id = select({ first, count, total: 11463 }, 11463, 11467, gid); if (id !== null) seen.push(id); }
  }
  assert.deepEqual(seen, Array.from({ length: 11463 }, (_, i) => i));
  for (const range of [{ first: 12, count: 1, total: 12 }, { first: 13, count: 0, total: 12 },
    { first: 0xffffffff, count: 2, total: 0xffffffff }, { first: 3, count: 10, total: 12 },
    { first: 0, count: 1, total: 12, reserved: 1 }]) assert.equal(select(range, 12, 16, 0), null);
  assert.equal(select({ first: 12, count: 0, total: 12 }, 12, 16, 0), null);
  assert.equal(select({ first: 0xfffffffe, count: 1, total: 0xffffffff }, 0xffffffff, 0xffffffff, 0), 0xfffffffe);
  assert.equal(select({ first: 8, count: 3, total: 100 }, 12, 10, 0), null);
});

test('namespace, bindings, source and range-selector drift fail closed', () => {
  for (const name of ['QaBodyRange', 'qaBodyRange']) assert.throws(() => build({ ...reference, code: reference.code + `\nconst ${name} = 0u;` }, selector), /collision/);
  const collision = structuredClone(reference); collision.bindGroups[3].entries.push({ binding: 2 });
  assert.throws(() => build(collision, selector), /collision/);
  for (const [before, after] of [['let stepLimit = 1024;', 'let stepLimit = 512;'],
    ['bodyQueryResults[gid.x]', 'bodyQueryResults[gid.x + 1u]']]) {
    assert.ok(reference.code.includes(before)); assert.throws(() => build({ ...reference, code: reference.code.replace(before, after) }, selector), /source drift/);
  }
  for (const change of [r => ({ ...r, start: r.start + 1 }), r => ({ ...r, end: r.end + 1 }), r => ({ ...r, text: r.text + ' ' })]) {
    assert.throws(() => build(reference, { ...selector, functionRange(code, name) { return change(selector.functionRange(code, name)); } }), /range drift/);
  }
  assert.throws(() => build(candidate, selector), /collision/);
});

test('unsupported layout types, sizes, visibility, sparse groups and ordinary options reject', () => {
  for (const edit of [s => { s.bindGroups[3].entries.pop(); }, s => { s.bindGroups[3].entries[0].buffer.type = 'storage'; },
    s => { s.bindGroups[3].entries[1].buffer.minBindingSize = 8; }, s => { s.bindGroups[3].entries[0].buffer.minBindingSize = 16; },
    s => { s.bindGroups[3].entries[1].visibility = 0; }, s => { s.bindGroups[3].entries[0].buffer.hasDynamicOffset = true; },
    s => { delete s.bindGroups[2]; }, s => { delete s.bindGroups[3].entries[0]; }]) {
    const stage = structuredClone(reference); edit(stage); assert.throws(() => build(stage, selector));
  }
  assert.throws(() => build(reference, selector, {}));
  for (const stage of [null, {}, { ...reference, entryPoint: 'other' }]) assert.throws(() => build(stage, selector));
});

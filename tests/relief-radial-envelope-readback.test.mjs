import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { boundReliefRadialF32 } from '../tools/relief-radial-envelope.mjs';
import { f32Mix } from '../tools/relief-f32-blend.mjs';
import { f32Sub } from '../tools/relief-f32-ops.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = {
  'relief-rounding-budget.mjs': '877742b50dbf61627578e4b586510d8a387ee92845c76dc05b70b10e6cce7946',
  'relief-radial-envelope.mjs': 'c1d433cc683e605db337063c4622020b60bc119016657bdba536a74626c11ac6',
};
function load(path, hash, length, cap = 1024 * 1024) {
  const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: cap });
  if (length !== null) assert.equal(bytes.length, length);
  assert.equal(sha(bytes), hash);
  return bytes;
}
const rawReport = load('relief-radial-envelope-20261107/report.json.gz',
  '789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30', 3605814, 4 * 1024 * 1024);
const report = JSON.parse(rawReport);
const cases = JSON.parse(load('relief-geographic-observer-20261107/cases.json.gz',
  'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae', 1940808, 2 * 1024 * 1024));
const cohort = JSON.parse(load('relief-segment-cover-20261106/cohort.json.gz',
  'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 480502));
const actor = JSON.parse(load('relief-point-sample-envelope-20261107/cpu-report.json.gz',
  'd5397659f4cac8492d56520e9c0e22f7ba0a9ff816582ed6c4282dea886b12be', 7916211, 8 * 1024 * 1024));
const parent = JSON.parse(load('relief-geographic-support-20261107/report.json.gz',
  'b7012ddba54b6737b1aa439d5539bc59dcbff6f4a97fc862f798447798432197', null, 20 * 1024 * 1024));
const gpu = Object.fromEntries([
  ['normal', 'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957'],
  ['changed', '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d'],
].map(([name, hash]) => [name, load('relief-geographic-observer-20261107/' + name + '.bin.gz', hash, 427040)]));
const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz',
  '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53', 496);
const vec = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
const frame = { radius: vec(22)[1], cameraHeight: vec(14)[3], cameraPosition: vec(1).slice(0, 3), bodyCenter: vec(14).slice(0, 3) };
const contains = (range, x) => {
  assert.ok(Array.isArray(range) && range.length === 2 && range.every(Number.isFinite));
  assert.ok(range[0] <= x && x <= range[1]);
};
function flags(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(item, false, key);
    flags(item);
  }
}
function identity(value) {
  assert.deepEqual(value.sourcePins, pins);
  assert.deepEqual(value.frame, frame);
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(value[key], false);
  flags(value);
  assert.match(value.scope, /not new GPU execution/);
}
function pointRows(group, name) {
  assert.equal(group.samples, cases.length);
  assert.equal(group.bounds.length, cases.length);
  let maximumWidth = 0;
  group.bounds.forEach((row, i) => {
    assert.equal(row.index, i);
    assert.equal(row.queryIndex, cases[i].queryIndex);
    assert.equal(row.reason, null);
    assert.equal(row.observed, gpu[name].readFloatLE(i * 80 + 72));
    contains(row.radial, row.observed);
    maximumWidth = Math.max(maximumWidth, row.radial[1] - row.radial[0]);
  });
  assert.equal(group.supported, 5334);
  assert.equal(group.unresolved, 0);
  assert.equal(group.escapes, 0);
  assert.equal(group.maximumWidth, maximumWidth);
  assert.equal(maximumWidth, .5517578125);
}
function sourceRows(a, p, queryIndex, key, index) {
  assert.equal(a.queryIndex, queryIndex);
  assert.equal(p.queryIndex, queryIndex);
  assert.equal(a[key], index);
  assert.equal(p[key], index);
}
const compose = (radial, a, p) => radial && a.height && p.parent?.height
  ? f32Sub(radial, f32Mix(p.parent.height, a.height, a.weight)) : null;
function segmentRows(segments, recompose = false) {
  assert.equal(segments.rays.length, cohort.results.length);
  let total = 0, supported = 0, positive = 0, rootLeaves = 0;
  segments.rays.forEach((ray, i) => {
    const original = cohort.results[i];
    assert.equal(ray.queryIndex, original.index);
    assert.equal(ray.expectedRoot, original.expectedRoot);
    assert.equal(ray.bounds.length, original.cover.leaves.length);
    let rayPositive = 0;
    ray.bounds.forEach((row, leafIndex) => {
      const a = actor.segments.bounds[total], p = parent.segments.bounds[total++];
      sourceRows(a, p, ray.queryIndex, 'leafIndex', leafIndex);
      assert.equal(row.leafIndex, leafIndex);
      assert.deepEqual(row.interval, original.cover.leaves[leafIndex].interval);
      const expectedSupport = !!(row.radial && a.height && p.parent?.height);
      assert.equal(row.field !== null, expectedSupport);
      if (row.radial) contains(row.radial, row.radial[0]);
      if (recompose) assert.deepEqual(row.field, compose(row.radial, a, p));
      if (row.field) { contains(row.field, row.field[0]); supported++; }
      assert.equal(row.threshold, Math.max(.05, Math.abs(row.interval[1]) * 1e-6));
      assert.equal(row.positiveInModel, row.field !== null && row.field[0] > row.threshold);
      assert.equal(row.canRejectRay, false);
      rayPositive += Number(row.positiveInModel);
      if (ray.expectedRoot > 0 && row.interval[0] <= ray.expectedRoot && ray.expectedRoot <= row.interval[1]) {
        rootLeaves++;
        assert.equal(row.positiveInModel, false);
      }
    });
    positive += rayPositive;
    assert.equal(ray.positiveLeaves, rayPositive);
    assert.equal(ray.wholeRayPositiveInModel, ray.bounds.every(row => row.positiveInModel));
    assert.equal(ray.wholeRayPositiveInModel, false);
  });
  assert.equal(rootLeaves, 4);
  assert.deepEqual([total, supported, total - supported, positive], [1136, 1108, 28, 531]);
  assert.deepEqual([segments.total, segments.supported, segments.unresolved, segments.positiveInModel], [total, supported, total - supported, positive]);
}

test('fixed CPU receipt, normalized source pins and false acceptance scope', () => {
  identity(report);
  for (const [name, hash] of Object.entries(pins)) {
    assert.equal(sha(readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')), hash);
  }
  assert.equal(cases.length, 5334);
  assert.equal(cohort.results.length, 12);
});

test('normal and changed radial observations exactly match prior 80B GPU lanes', () => {
  pointRows(report.normal, 'normal');
  pointRows(report.changed, 'changed');
  for (const name of ['normal', 'changed']) {
    for (let i = cases.length * 80; i < gpu[name].length; i += 4) assert.equal(gpu[name].readUInt32LE(i), 0x7fc0a111);
  }
  assert.equal('fieldSupported' in report.changed, false);
  assert.ok(report.changed.bounds.every(row => !('field' in row) && !('fieldObserved' in row)));
});

test('normal-only field recomposition uses pinned actor and parent point rows', () => {
  let width = 0;
  report.normal.bounds.forEach((row, i) => {
    const a = actor.points.bounds[i], p = parent.points.bounds[i];
    sourceRows(a, p, row.queryIndex, 'index', i);
    assert.deepEqual(row.field, compose(row.radial, a, p));
    assert.equal(row.fieldObserved, gpu.normal.readFloatLE(i * 80 + 12));
    contains(row.field, row.fieldObserved);
    width = Math.max(width, row.field[1] - row.field[0]);
  });
  assert.deepEqual([report.normal.fieldSupported, report.normal.fieldUnresolved, report.normal.fieldEscapes], [5334, 0, 0]);
  assert.equal(width, 28.20458984375);
  assert.equal(report.normal.maximumFieldWidth, width);
});

test('all cohort leaves remain ordered, including unresolved and root-containing leaves', () => {
  segmentRows(report.segments, true);
});

test('selected source radial replay is consistency only, including all hit controls', () => {
  const indices = new Set(cases.flatMap((row, i) => i % 211 === 0 || row.kind === 'hit-root-control' ? [i] : []));
  assert.equal(cases.filter(row => row.kind === 'hit-root-control').length, 4);
  for (const i of indices) for (const name of ['normal', 'changed']) {
    const sample = cases[i];
    const origin = sample.origin.map((v, axis) => name === 'changed' && axis === 1 ? Math.fround(v + 16) : v);
    const replay = boundReliefRadialF32(frame, { origin, direction: sample.direction, minimumT: sample.parameter, maximumT: sample.parameter });
    assert.equal(replay.operationTreeSupported, true);
    assert.deepEqual(replay.radial, report[name].bounds[i].radial);
    assert.equal(replay.reason, report[name].bounds[i].reason);
    flags(replay);
  }
});

test('semantic mutants cannot drop unresolved leaves or forge source/certificate metadata', () => {
  const mutate = (edit, verify) => {
    const copy = structuredClone(report);
    edit(copy);
    // A refreshed receipt digest is not semantic validation.
    assert.notEqual(sha(JSON.stringify(copy)), sha(JSON.stringify(report)));
    assert.throws(() => verify(copy));
  };
  mutate(r => r.segments.rays[0].bounds.pop(), r => segmentRows(r.segments));
  mutate(r => {
    const leaf = r.segments.rays.flatMap(ray => ray.bounds).find(row => row.field === null);
    leaf.field = [1, 2]; leaf.positiveInModel = true;
  }, r => segmentRows(r.segments));
  mutate(r => r.sourcePins['relief-radial-envelope.mjs'] = '0'.repeat(64), identity);
  mutate(r => r.normal.bounds[0].fieldCertificate = true, identity);
  mutate(r => r.normal.bounds[0].observed += 1, r => pointRows(r.normal, 'normal'));
  mutate(r => r.segments.rays[0].wholeRayPositiveInModel = true, r => segmentRows(r.segments));
});

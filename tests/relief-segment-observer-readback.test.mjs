import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { createWorldHeightSupport } from '../tools/world-height-support.mjs';

// Offline retained-byte checks, not runtime attestation or an all-points certificate.
const root = new URL('../docs/evidence/', import.meta.url);
const load = (path, max = 2 * 1024 * 1024) => gunzipSync(readFileSync(new URL(path, root)), { maxOutputLength: max });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = JSON.parse(readFileSync(new URL('relief-segment-observer-20261107/report.json', root)));
const n = 5334, poison = 0x7fc0a111;
const pins = {
  'inputs.bin': [170688, 'dd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370'],
  'cases.json': [1940808, 'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae'],
  'stage.json': [21779, '68fcebb960e55af1120e746581f8e1da477e860e682d9fcf22e79716a49c5aef'],
  'normal.bin': [85408, '8888c264cdab8a5b09ccc3a40db0d3f354fa851790483182e27024c735526ceb'],
  'changed-inputs.bin': [170688, 'c5b86debd406206d13eee0a71c83f070af80dc3390b0631273c1282039ad3574'],
  'changed.bin': [85408, '987b2057905e885532e09b74d00ecdb73287d78a6198260b7dc20fb1af02df42'],
  'omitted.bin': [85408, 'f20c0675ed651da0f800c9ead8db8037ef31082ffe9fea00c671ea276058eb34'],
};
const buffers = Object.fromEntries(Object.keys(pins).map(name => [name, load(`relief-segment-observer-20261107/${name}.gz`)]));
const cohortBytes = load('relief-segment-cover-20261106/cohort.json.gz', 1024 * 1024);
assert.equal(sha(cohortBytes), 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d');
const cohort = JSON.parse(cohortBytes);
const queries = load('relief-query-counters-20261106/queries.bin.gz');
assert.equal(sha(queries), '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d');
const roots = load('relief-query-counters-20261106/root.bin.gz');
assert.equal(sha(roots), '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36');
const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz');
assert.equal(uniform.length, 496);
assert.equal(sha(uniform), '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
// Decode the complete field once, with an explicit little-endian word conversion.
const field = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
assert.equal(field.length, 20635844);
assert.equal(sha(field), '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
const floats = new Float32Array(field.length / 4);
for (let i = 0; i < floats.length; i++) floats[i] = field.readFloatLE(i * 4);
const snapshot = prepareCapturedHeightHierarchies(floats);
const vector = index => [0, 1, 2, 3].map(lane => uniform.readFloatLE(index * 16 + lane * 4));
const body = vector(14), camera = vector(1), character = vector(22);
const model = createWorldHeightSupport(snapshot, { radius: character[1], cameraHeight: body[3],
  cameraPosition: camera.slice(0, 3), bodyCenter: body.slice(0, 3) });
assert.equal(model.frameSha256, '71a9749136bb19c9b00268b1e6020f3eefad59d4681aaaa597ed81174fa8f657');
assert.equal(model.logicalSha256, '70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d');

function representableInside(a, b, fraction) {
  let t = Math.fround(a + (b - a) * fraction);
  const bits = Buffer.alloc(4); bits.writeFloatLE(t);
  if (t < a) { bits.writeUInt32LE(bits.readUInt32LE() + 1); t = bits.readFloatLE(); }
  if (t > b) { bits.writeFloatLE(t); bits.writeUInt32LE(bits.readUInt32LE() - 1); t = bits.readFloatLE(); }
  assert.ok(t >= a && t <= b); return t;
}
const expectedCases = [];
for (const row of cohort.results) {
  assert.equal(row.expectedRoot, roots.readFloatLE(row.index * 4));
  assert.deepEqual(row.ray.origin, [0, 4, 8].map(offset => queries.readFloatLE(row.index * 32 + offset)));
  assert.deepEqual(row.ray.direction, [16, 20, 24].map(offset => queries.readFloatLE(row.index * 32 + offset)));
  row.cover.leaves.forEach((leaf, leafIndex) => {
    if (leaf.reason === 'budget') return;
    for (const fraction of [0, .25, .5, .75, 1]) expectedCases.push({ queryIndex: row.index, leafIndex, fraction,
      kind: 'leaf', parameter: representableInside(...leaf.interval, fraction), interval: [...leaf.interval],
      fieldBound: [...leaf.field], numericallyClear: leaf.numericallyClear,
      origin: [...row.ray.origin], direction: [...row.ray.direction] });
  });
  if (row.expectedRoot > 0) expectedCases.push({ queryIndex: row.index, kind: 'hit-root-control', parameter: row.expectedRoot,
    origin: [...row.ray.origin], direction: [...row.ray.direction] });
}
assert.equal(expectedCases.length, n);
const falseFlags = object => {
  if (!object || typeof object !== 'object') return;
  for (const [key, value] of Object.entries(object)) {
    if (/Accepted$|Certificate$/.test(key) || key === 'canRejectRay') assert.equal(value, false, 'acceptance/certificate flag');
    else if (value && typeof value === 'object') falseFlags(value);
  }
};

function verify(r = report, b = buffers) {
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []); assert.equal(r.samples, n); falseFlags(r);
  for (const key of ['canRejectRay', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(r[key], false);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(r.analysis?.[key], false);
  assert.equal(r.cohortSha256, sha(cohortBytes));
  assert.ok(Array.isArray(r.artifacts)); assert.equal(r.artifacts.length, 7);
  assert.deepEqual(r.artifacts.map(a => a?.name).sort(), Object.keys(pins).sort(), 'seven artifact names');
  assert.deepEqual(Object.keys(b).sort(), Object.keys(pins).sort(), 'seven buffers');
  for (const artifact of r.artifacts) {
    assert.ok(Buffer.isBuffer(b[artifact.name]), 'artifact Buffer type');
    assert.equal(artifact.bytes, pins[artifact.name][0], 'fixed artifact extent');
    assert.equal(b[artifact.name].length, artifact.bytes, 'raw artifact extent');
    assert.equal(sha(b[artifact.name]), artifact.sha256, 'manifest digest');
  }
  const cases = JSON.parse(b['cases.json']), stage = JSON.parse(b['stage.json']);
  assert.deepEqual(cases, expectedCases, 'full pinned cohort/case mapping including F32 parameter');
  falseFlags(stage);
  assert.equal(stage.entryPoint, 'qaReliefSegmentObserverMain');
  assert.equal(sha(stage.code), 'ebe383ba16095f801e3d5fa6c7cf8b4015a7415d2bdeee58b7a9123886367e04', 'fixed stage source pin');
  assert.equal(r.stageSha256, sha(stage.code));
  assert.deepEqual(stage.bindGroups, [{ entries: [
    { binding: 0, visibility: 4, buffer: { type: 'uniform' } },
    { binding: 18, visibility: 4, buffer: { type: 'read-only-storage' } },
  ] }, { entries: [] }, { entries: [] }, { entries: [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } },
  ] }]);
  let violations = 0, clearSamples = 0, clearUnsafe = 0, minimumClearMargin = Infinity;
  let maximumLowViolation = 0, maximumHighViolation = 0, maximumPositionError = 0, maximumModelFieldError = 0, changedFields = 0;
  for (let i = 0; i < n; i++) {
    const sample = cases[i], at = i * 32;
    const expected = Buffer.alloc(32);
    sample.origin.forEach((v, lane) => expected.writeFloatLE(v, lane * 4));
    expected.writeFloatLE(sample.parameter, 12);
    sample.direction.forEach((v, lane) => expected.writeFloatLE(v, 16 + lane * 4));
    assert.ok(b['inputs.bin'].subarray(at, at + 32).equals(expected), 'exact packed input including zero padding');
    expected.writeFloatLE(sample.origin[1] + 16, 4);
    assert.ok(b['changed-inputs.bin'].subarray(at, at + 32).equals(expected), 'changed input only origin Y +16 exact F32 bits');
    const normal = [0, 4, 8, 12].map(offset => b['normal.bin'].readFloatLE(i * 16 + offset));
    const changed = [0, 4, 8, 12].map(offset => b['changed.bin'].readFloatLE(i * 16 + offset));
    assert.ok(normal.every(Number.isFinite) && changed.every(Number.isFinite), 'finite normal/changed output');
    changedFields += Number(b['normal.bin'].readUInt32LE(i * 16 + 12) !== b['changed.bin'].readUInt32LE(i * 16 + 12));
    const position = normal.slice(0, 3), fieldValue = normal[3];
    position.forEach((value, lane) => {
      const ideal = sample.origin[lane] + sample.direction[lane] * sample.parameter;
      maximumPositionError = Math.max(maximumPositionError, Math.abs(value - ideal));
    });
    const f64 = model.sample(position).field;
    assert.ok(Number.isFinite(f64)); maximumModelFieldError = Math.max(maximumModelFieldError, Math.abs(fieldValue - f64));
    if (sample.kind === 'leaf') {
      assert.ok(sample.parameter >= sample.interval[0] && sample.parameter <= sample.interval[1]);
      const low = Math.max(0, sample.fieldBound[0] - fieldValue), high = Math.max(0, fieldValue - sample.fieldBound[1]);
      maximumLowViolation = Math.max(maximumLowViolation, low); maximumHighViolation = Math.max(maximumHighViolation, high);
      violations += Number(low > 0 || high > 0);
      if (sample.numericallyClear) {
        clearSamples++; const margin = fieldValue - Math.max(.05, Math.abs(sample.parameter) * 1e-6);
        minimumClearMargin = Math.min(minimumClearMargin, margin); clearUnsafe += Number(!(margin > 0));
      }
    }
  }
  for (const name of ['normal.bin', 'changed.bin']) for (let at = n * 16; at < b[name].length; at += 4) assert.equal(b[name].readUInt32LE(at), poison, 'tail poison');
  for (let at = 0; at < b['omitted.bin'].length; at += 4) assert.equal(b['omitted.bin'].readUInt32LE(at), poison, 'omission poison');
  const analysis = { samples: n, violations, clearSamples, clearUnsafe, minimumClearMargin,
    maximumLowViolation, maximumHighViolation, maximumPositionError, maximumModelFieldError };
  assert.equal(violations, 0, 'sampled bound containment'); assert.equal(clearUnsafe, 0, 'sampled clearance');
  assert.equal(clearSamples, 610); assert.equal(changedFields, n); assert.equal(r.changedFields, changedFields);
  assert.equal(minimumClearMargin, .159930419921875);
  assert.equal(maximumPositionError, .011415138840675354);
  assert.equal(maximumModelFieldError, .007246426504025294, 'selected F64 difference at recorded GPU position');
  for (const [key, value] of Object.entries(analysis)) assert.equal(r.analysis[key], value, 'independent report summary: ' + key);
  assert.deepEqual(r.analysis.worst, []); assert.equal(r.analysis.sampledBoundsContained, true); assert.equal(r.analysis.sampledClearancePreserved, true);
  for (const [name, [, pin]] of Object.entries(pins)) assert.equal(sha(b[name]), pin, 'fixed byte pin: ' + name);
  return analysis;
}
function mutate(edits) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of edits) {
    b[name] = Buffer.from(b[name]); const replacement = edit(b[name]); if (replacement) b[name] = replacement;
    Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
  }
  return [r, b];
}
const word = (name, at, value) => [name, bytes => { bytes.writeUInt32LE(value, at); }];
const jsonEdit = (name, edit) => [name, bytes => {
  const value = JSON.parse(bytes); edit(value);
  const encoded = Buffer.from(JSON.stringify(value));
  return encoded.length <= bytes.length ? Buffer.concat([encoded, Buffer.alloc(bytes.length - encoded.length, 0x20)]) : encoded;
}];

test('all seven fixed retained artifacts independently reproduce containment, controls and selected F64 errors', () => {
  const result = verify(); assert.equal(result.clearSamples, 610); assert.equal(result.violations, 0);
  assert.equal(result.maximumModelFieldError, .007246426504025294);
});

test('four fixed captured-root parameters observe exact fields within canonical tolerance, not recomputed roots', () => {
  const expected = new Map([[9874, .018157958984375], [4988, .04083251953125],
    [3881, .033233642578125], [10296, .027069091796875]]);
  let controls = 0;
  expectedCases.forEach((sample, index) => {
    if (sample.kind !== 'hit-root-control') return;
    controls++;
    assert.equal(sample.parameter, roots.readFloatLE(sample.queryIndex * 4));
    const observed = buffers['normal.bin'].readFloatLE(index * 16 + 12);
    assert.equal(observed, expected.get(sample.queryIndex));
    const tolerance = Math.max(.05, Math.abs(sample.parameter) * 1e-6);
    assert.equal(tolerance, .05); assert.ok(Math.abs(observed) <= tolerance);
    expected.delete(sample.queryIndex);
  });
  assert.equal(controls, 4); assert.equal(expected.size, 0);
});

for (const [name, [size]] of Object.entries(pins)) test(`${name}: strict type/extent and manifest digest`, () => {
  for (const bad of [undefined, new Uint8Array(buffers[name]), Buffer.alloc(0)]) assert.throws(() => verify(report, { ...buffers, [name]: bad }), /type|extent/);
  for (const delta of [-4, 4]) {
    const r = structuredClone(report), b = { ...buffers };
    b[name] = delta < 0 ? b[name].subarray(0, size + delta) : Buffer.concat([b[name], Buffer.alloc(delta)]);
    Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
    assert.throws(() => verify(r, b), /extent/);
  }
  const r = structuredClone(report); r.artifacts.find(a => a.name === name).sha256 = '0'.repeat(64);
  assert.throws(() => verify(r), /digest/);
});

test('rehashed output mutants cannot hide nonfinite fields, bound escapes, changed-control forgery or poisoned-tail writes', () => {
  for (const name of ['normal.bin', 'changed.bin']) {
    assert.throws(() => verify(...mutate([word(name, 12, 0x7f800000)])), /finite/);
    for (const at of [n * 16, buffers[name].length - 4]) assert.throws(() => verify(...mutate([word(name, at, 0)])), /tail poison/);
  }
  assert.throws(() => verify(...mutate([word('normal.bin', 12, 0x47000000)])), /containment/);
  assert.throws(() => verify(...mutate([word('normal.bin', 12, 0)])), /containment|clearance/);
  assert.throws(() => verify(...mutate([word('normal.bin', 12, (buffers['normal.bin'].readUInt32LE(12) ^ 1) >>> 0)])));
  assert.throws(() => verify(...mutate([word('omitted.bin', 0, 0)])), /omission poison/);
  assert.throws(() => verify(...mutate([['changed.bin', bytes => { buffers['normal.bin'].copy(bytes, 12, 12, 16); }]])));
  assert.throws(() => verify(...mutate([word('normal.bin', 0, (buffers['normal.bin'].readUInt32LE(0) ^ 1) >>> 0)])), /fixed byte pin|summary/);
});

test('rehashing inputs cannot hide padding, parameter, extra changed lanes or wrong Y increment', () => {
  for (const [name, at, value] of [['inputs.bin', 28, 1], ['inputs.bin', 12, 0x3f800000],
    ['changed-inputs.bin', 0, 0], ['changed-inputs.bin', 4, 0], ['changed-inputs.bin', 28, 1]]) {
    assert.throws(() => verify(...mutate([word(name, at, value)])), /packed input|changed input/);
  }
});

test('cases and stage semantic mutants fail even with recomputed manifest digests', () => {
  // Same-width numeric edits reach semantic checks instead of stopping at extent.
  for (const change of [cases => { cases[0].queryIndex = 10235; }, cases => { cases[0].leafIndex = 1; },
    cases => { cases[0].parameter = 1; }, cases => { cases[0].interval[0] = 1; },
    cases => { cases[0].fieldBound[0] += 1; }, cases => { cases[0].numericallyClear = false; }]) {
    assert.throws(() => verify(...mutate([jsonEdit('cases.json', change)])), /case mapping/);
  }
  assert.throws(() => verify(...mutate([jsonEdit('stage.json', stage => { stage.code = stage.code.replace('sample.origin +', 'sample.origin -'); })])), /source pin/);
  assert.throws(() => verify(...mutate([jsonEdit('stage.json', stage => { stage.bindGroups[3].entries[1].buffer.minBindingSize = 32; })])));
});

test('manifest membership, claimed summaries and acceptance metadata cannot substitute for retained checks', () => {
  for (const edit of [r => r.artifacts.pop(), r => r.artifacts.push(r.artifacts[0]),
    r => { r.artifacts[0] = r.artifacts[1]; }, r => { r.artifacts[0].name = '../foreign'; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r));
  }
  assert.throws(() => verify(report, { ...buffers, foreign: Buffer.alloc(0) }), /seven buffers/);
  for (const edit of [r => { r.ok = false; }, r => { r.errors = ['error']; }, r => { r.samples--; },
    r => { r.analysis.minimumClearMargin += 1; }, r => { r.analysis.maximumModelFieldError = 0; },
    r => { r.analysis.violations = 1; }, r => { r.cohortSha256 = '0'.repeat(64); },
    r => { r.canRejectRay = true; }, r => { r.analysis.portableWgslCertificate = true; }, r => { r.performanceAccepted = true; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r));
  }
});

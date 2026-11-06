import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzePointCoordinateReadback } from '../tools/relief-point-coordinate-observer-cases.mjs';

// Retained-byte checks and same-helper consistency only, not a new GPU execution.
const evidence = new URL('../docs/evidence/', import.meta.url);
const load = (path, max = 2 * 1024 * 1024) => gunzipSync(readFileSync(new URL(path, evidence)), { maxOutputLength: max });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = JSON.parse(readFileSync(new URL('relief-point-coordinate-observer-20261107/report.json', evidence)));
const n = 5334, poison = 0x7fc0a111;
const stageSHA = '04cd14906443279682c4d013429df3403fd8677dddba8f4cbc15b187646cea68';
const frameSHA = '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22';
const pins = {
  'inputs.bin': [170688, 'dd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370'],
  'cases.json': [1940808, 'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae'],
  'stage.json': [22140, '977ef933a0523138cc6449ece6ab00657ea2512a50e1c8db61209c657b8393b1'],
  'normal.bin': [170816, '28cbf7fd0c6bfb88ed1195c7252501d428cdccdda56c4b5548c5a98f57c63109'],
  'changed-inputs.bin': [170688, 'c5b86debd406206d13eee0a71c83f070af80dc3390b0631273c1282039ad3574'],
  'changed.bin': [170816, '7681999dd7a4e55870999ef60ead242022e6ba45df763d2aac1123fe2e45285b'],
  'omitted.bin': [170816, 'bf8916ffd9647a4e9ad301c81d4bc35acfa2500625394029e3319bc39dd53209'],
};
const buffers = Object.fromEntries(Object.keys(pins).map(name => [name, load(`relief-point-coordinate-observer-20261107/${name}.gz`)]));
const cases = JSON.parse(buffers['cases.json']);
const old = Object.fromEntries(['normal.bin', 'changed.bin'].map(name => [name, load(`relief-segment-observer-20261107/${name}.gz`)]));
assert.equal(sha(old['normal.bin']), '8888c264cdab8a5b09ccc3a40db0d3f354fa851790483182e27024c735526ceb');
assert.equal(sha(old['changed.bin']), '987b2057905e885532e09b74d00ecdb73287d78a6198260b7dc20fb1af02df42');
// Complete field loaded once; no hierarchy/model construction is needed here.
const field = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
assert.equal(field.length, 20635844);
assert.equal(sha(field), '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
assert.equal(field.readFloatLE(60), 2695220);
const frameBytes = Buffer.from(field.subarray(2695224 * 4, (2695224 + 32) * 4));
assert.equal(sha(frameBytes), frameSHA);
const frame = Object.freeze(Array.from({ length: 32 }, (_, i) => frameBytes.readFloatLE(i * 4)));
const changedCases = cases.map(sample => ({ ...sample,
  origin: sample.origin.map((v, i) => i === 1 ? Math.fround(v + 16) : v), direction: [...sample.direction] }));
// These two complete replays use the production diagnostic helper: consistency,
// not an independent proof of its F32 coordinate envelope.
const normalReplay = JSON.parse(JSON.stringify(analyzePointCoordinateReadback(cases, buffers['normal.bin'], frame)));
const changedReplay = JSON.parse(JSON.stringify(analyzePointCoordinateReadback(changedCases, buffers['changed.bin'], frame)));

function falseFlags(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (/Accepted$|Certificate$/.test(key) || key === 'canRejectRay') assert.equal(item, false, 'false acceptance/certificate flags');
    else if (item && typeof item === 'object') falseFlags(item);
  }
}
function verify(r = report, b = buffers) {
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []); assert.equal(r.samples, n); assert.equal(r.outputStride, 32);
  assert.equal(r.stageSha256, stageSHA); assert.equal(r.frameSha256, frameSHA);
  assert.equal(r.cohortSha256, 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d');
  falseFlags(r);
  for (const key of ['canRejectRay', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(r[key], false);
  assert.ok(Array.isArray(r.artifacts)); assert.equal(r.artifacts.length, 7);
  assert.deepEqual(r.artifacts.map(a => a?.name).sort(), Object.keys(pins).sort(), 'seven exact artifact names');
  assert.deepEqual(Object.keys(b).sort(), Object.keys(pins).sort(), 'seven exact buffers');
  for (const artifact of r.artifacts) {
    assert.ok(Buffer.isBuffer(b[artifact.name]), 'artifact Buffer type');
    assert.equal(artifact.bytes, pins[artifact.name][0], 'fixed artifact extent');
    assert.equal(b[artifact.name].length, artifact.bytes, 'raw artifact extent');
    assert.equal(sha(b[artifact.name]), artifact.sha256, 'manifest digest');
  }
  const decoded = JSON.parse(b['cases.json']), stage = JSON.parse(b['stage.json']);
  assert.deepEqual(decoded, cases, 'pinned complete cases'); assert.equal(decoded.length, n);
  falseFlags(stage); assert.equal(sha(stage.code), stageSHA, 'fixed WGSL pin');
  assert.equal(stage.entryPoint, 'qaReliefSegmentObserverMain'); assert.equal(stage.manifest.outputStride, 32);
  assert.equal(stage.manifest.recordsActualWgslCoordinates, true);
  assert.deepEqual(stage.bindGroups[3].entries, [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 32 } },
  ]);
  let changedFields = 0, changedCoordinates = 0;
  for (let i = 0; i < n; i++) {
    const sample = decoded[i], packed = Buffer.alloc(32);
    sample.origin.forEach((v, lane) => packed.writeFloatLE(v, lane * 4)); packed.writeFloatLE(sample.parameter, 12);
    sample.direction.forEach((v, lane) => packed.writeFloatLE(v, 16 + lane * 4));
    assert.ok(b['inputs.bin'].subarray(i * 32, i * 32 + 32).equals(packed), 'exact normal input with zero padding');
    packed.writeFloatLE(sample.origin[1] + 16, 4);
    assert.ok(b['changed-inputs.bin'].subarray(i * 32, i * 32 + 32).equals(packed), 'only origin-Y +16 changed, exact F32 bits');
    for (const name of ['normal.bin', 'changed.bin']) {
      for (let lane = 0; lane < 8; lane++) assert.ok(Number.isFinite(b[name].readFloatLE(i * 32 + lane * 4)), 'eight finite output lanes');
      assert.equal(b[name].readFloatLE(i * 32 + 24), 0, 'coordinate pad0');
      assert.equal(b[name].readFloatLE(i * 32 + 28), 0, 'coordinate pad1');
      assert.ok(b[name].subarray(i * 32, i * 32 + 16).equals(old[name].subarray(i * 16, i * 16 + 16)), 'exact old observer position/field vec4');
    }
    changedFields += Number(b['normal.bin'].readUInt32LE(i * 32 + 12) !== b['changed.bin'].readUInt32LE(i * 32 + 12));
    changedCoordinates += Number(!b['normal.bin'].subarray(i * 32 + 16, i * 32 + 24).equals(b['changed.bin'].subarray(i * 32 + 16, i * 32 + 24)));
  }
  for (const name of ['normal.bin', 'changed.bin']) {
    for (let at = n * 32; at < b[name].length; at += 4) assert.equal(b[name].readUInt32LE(at), poison, 'four output-tail records poison');
    const compact = Buffer.alloc((n + 4) * 16);
    for (let i = 0; i < n + 4; i++) b[name].copy(compact, i * 16, i * 32, i * 32 + 16);
    assert.ok(compact.equals(old[name]), 'full compact first-vec4 byte identity including tails');
  }
  for (let at = 0; at < b['omitted.bin'].length; at += 4) assert.equal(b['omitted.bin'].readUInt32LE(at), poison, 'omitted full poison');
  assert.equal(changedFields, n, 'all fields changed'); assert.equal(changedCoordinates, n, 'all coordinates changed');
  assert.equal(r.changedFields, changedFields); assert.equal(r.changedCoordinates, changedCoordinates);
  assert.deepEqual(r.coordinateAnalysis, normalReplay, 'normal same-helper replay consistency');
  assert.deepEqual(r.changedCoordinateAnalysis, changedReplay, 'changed same-helper replay consistency');
  for (const analysis of [normalReplay, changedReplay]) {
    assert.equal(analysis.samples, n); assert.equal(analysis.supported, n); assert.equal(analysis.unresolved, 0);
    assert.equal(analysis.positionEscapes, 0); assert.equal(analysis.coordinateEscapes, 0); assert.deepEqual(analysis.worst, []);
    for (const key of ['canRejectRay', 'portableWgslCertificate', 'mappingCertificate', 'fieldCertificate', 'performanceAccepted']) assert.equal(analysis[key], false);
  }
  assert.equal(normalReplay.maximumCoordinateWidthCells, 6.306640625);
  assert.equal(changedReplay.maximumCoordinateWidthCells, 6.3056640625);
  for (const [name, [, pin]] of Object.entries(pins)) assert.equal(sha(b[name]), pin, 'fixed artifact byte pin: ' + name);
}
function mutate(edits) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of edits) {
    b[name] = Buffer.from(b[name]); edit(b[name]);
    Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
  }
  return [r, b];
}
const word = (name, offset, value) => [name, bytes => { bytes.writeUInt32LE(value, offset); }];

test('seven retained artifacts, complete-field frame, input/control tuples and old vec4 outputs are pinned', () => { verify(); });

test('normal and changed coordinate analyses replay exactly, without new GPU execution or field certification', () => {
  assert.deepEqual(normalReplay, report.coordinateAnalysis); assert.deepEqual(changedReplay, report.changedCoordinateAnalysis);
  assert.equal(normalReplay.supported + normalReplay.unresolved, n); assert.equal(changedReplay.supported + changedReplay.unresolved, n);
  assert.equal(frameBytes.length, 128); assert.equal(sha(frameBytes), frameSHA);
});

test('artifact membership, extents, types and reported digests cannot replace raw fixture pins', () => {
  for (const edit of [r => r.artifacts.pop(), r => r.artifacts.push(r.artifacts[0]), r => { r.artifacts[0] = r.artifacts[1]; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r));
  }
  for (const name of Object.keys(pins)) {
    assert.throws(() => verify(report, { ...buffers, [name]: new Uint8Array(buffers[name]) }), /Buffer type/);
    const r = structuredClone(report), b = { ...buffers, [name]: buffers[name].subarray(0, buffers[name].length - 4) };
    Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
    assert.throws(() => verify(r, b), /extent/);
    const badHash = structuredClone(report); badHash.artifacts.find(a => a.name === name).sha256 = '0'.repeat(64);
    assert.throws(() => verify(badHash), /digest/);
  }
});

test('rehashed coordinate mutations fail pins; an independently gated single-case replay detects an actual escape', () => {
  const [r, b] = mutate([word('normal.bin', 16, 0x4e6e6b28)]); // 1e9 cells, finite but outside the selected envelope.
  assert.throws(() => verify(r, b), /fixed artifact byte pin/);
  const single = Buffer.alloc(5 * 32); b['normal.bin'].copy(single, 0, 0, 32);
  for (let at = 32; at < single.length; at += 4) single.writeUInt32LE(poison, at);
  assert.ok(analyzePointCoordinateReadback([cases[0]], single, frame).coordinateEscapes > 0);
  assert.throws(() => verify(...mutate([word('normal.bin', 16, 0x7fc0a111)])), /finite/);
  assert.throws(() => verify(...mutate([word('normal.bin', 24, 0x3f800000)])), /pad0/);
});

test('rehashed no-change, tail and omission mutations are rejected semantically', () => {
  assert.throws(() => verify(...mutate([['changed.bin', bytes => { buffers['normal.bin'].copy(bytes, 16, 16, 24); }]])), /all coordinates changed/);
  assert.throws(() => verify(...mutate([['changed.bin', bytes => { buffers['normal.bin'].copy(bytes, 12, 12, 16); }]])), /old observer/);
  for (const name of ['normal.bin', 'changed.bin']) for (const at of [n * 32, buffers[name].length - 4]) {
    assert.throws(() => verify(...mutate([word(name, at, 0)])), /tail/);
  }
  assert.throws(() => verify(...mutate([word('omitted.bin', 0, 0)])), /omitted full poison/);
  assert.throws(() => verify(...mutate([word('changed-inputs.bin', 4, 0)])), /only origin-Y/);
});

test('forged stage/frame identity, summary and acceptance claims reject; metadata is not attestation', () => {
  for (const edit of [r => { r.stageSha256 = '0'.repeat(64); }, r => { r.frameSha256 = '0'.repeat(64); },
    r => { r.ok = false; }, r => { r.errors = ['error']; }, r => { r.changedCoordinates--; },
    r => { r.coordinateAnalysis.coordinateEscapes = 1; }, r => { r.changedCoordinateAnalysis.maximumCoordinateWidthCells++; },
    r => { r.canRejectRay = true; }, r => { r.coordinateAnalysis.fieldCertificate = true; }, r => { r.performanceAccepted = true; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r));
  }
  assert.throws(() => verify(...mutate([['stage.json', bytes => {
    const text = bytes.toString(); assert.ok(text.includes('sample.origin +'));
    Buffer.from(text.replace('sample.origin +', 'sample.origin -')).copy(bytes);
  }]])), /WGSL pin/);
});

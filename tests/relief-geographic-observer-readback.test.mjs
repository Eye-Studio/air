import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { analyzeGeographicReadback } from '../tools/relief-geographic-observer-cases.mjs';

// Fixed retained-byte evidence; same-helper replay is consistency, not new GPU work.
const evidence = new URL('../docs/evidence/', import.meta.url);
const load = (path, max = 2 * 1024 * 1024) => gunzipSync(readFileSync(new URL(path, evidence)), { maxOutputLength: max });
const json = path => JSON.parse(readFileSync(new URL(path, evidence)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = json('relief-geographic-observer-20261107/report.json');
const guard = json('relief-geographic-observer-20261107/guard.json');
const n = 5334, poison = 0x7fc0a111;
const stageSHA = '40291dc1581dccefadf2da7c1ed3b0585f4267258553ced2505356b94b510b04';
const pins = {
  'inputs.bin': [170688, 'dd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370'],
  'cases.json': [1940808, 'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae'],
  'stage.json': [22906, 'f5344b62f350990b6e2d94bbf4c79968f385682f535f6c7a22e810933ccb1b4b'],
  'normal.bin': [427040, 'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957'],
  'changed-inputs.bin': [170688, 'c5b86debd406206d13eee0a71c83f070af80dc3390b0631273c1282039ad3574'],
  'changed.bin': [427040, '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d'],
  'omitted.bin': [427040, 'ca498a55dec2f22a8895a5a4977a248eaa41a78a839c649f77329ed08e54597d'],
};
const buffers = Object.fromEntries(Object.keys(pins).map(name => [name, load(`relief-geographic-observer-20261107/${name}.gz`)]));
const cases = JSON.parse(buffers['cases.json']);
const old = Object.fromEntries(['normal.bin', 'changed.bin'].map(name => [name, load(`relief-point-sample-envelope-20261107/${name}.gz`)]));
assert.equal(sha(old['normal.bin']), 'bfac9e15c7a1c38b5d059b30ea67017e6b3bd55e7c811ea4e4dc9f9e21c3eed3');
assert.equal(sha(old['changed.bin']), '98bc0d262fd9ebbb54cc039f579f71b5e3e275cadc432d35855f75a084ff0e83');
const field = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
assert.equal(field.length, 20635844); assert.equal(sha(field), '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
const words = Float32Array.from({ length: field.length / 4 }, (_, i) => field.readFloatLE(i * 4));
const snapshot = prepareCapturedHeightHierarchies(words);
assert.equal(snapshot.version, 3); assert.equal(snapshot.logicalSha256, '70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d');
const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz', 1024);
assert.equal(uniform.length, 496); assert.equal(sha(uniform), '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53');
const vec = i => [0, 1, 2, 3].map(lane => uniform.readFloatLE(i * 16 + lane * 4));
const camera = vec(1), body = vec(14), character = vec(22);
const frame = { radius: character[1], cameraHeight: body[3], cameraPosition: camera.slice(0, 3), bodyCenter: body.slice(0, 3) };
const changedCases = cases.map(sample => ({ ...sample, origin: sample.origin.map((v, i) => i === 1 ? Math.fround(v + 16) : v), direction: [...sample.direction] }));
// Exactly two full analyses. Mutants use byte checks or one-record analyzers.
const normalReplay = analyzeGeographicReadback(cases, buffers['normal.bin'], snapshot, frame);
const changedReplay = analyzeGeographicReadback(changedCases, buffers['changed.bin'], snapshot, frame);
function flags(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (/Accepted$|Certificate$/.test(key) || key === 'canRejectRay') assert.equal(item, false, 'false certificate/acceptance flag');
    else if (item && typeof item === 'object') flags(item);
  }
}
function verify(r = report, b = buffers) {
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []); assert.equal(r.samples, n); assert.equal(r.outputStride, 80);
  assert.equal(r.stageSha256, stageSHA); assert.deepEqual(r.worldFrame, frame, 'pinned uniform world frame');
  assert.equal(r.frameSha256, '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
  assert.equal(r.cohortSha256, 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d');
  flags(r); for (const key of ['canRejectRay', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(r[key], false);
  assert.equal(r.artifacts.length, 7); assert.deepEqual(r.artifacts.map(a => a?.name).sort(), Object.keys(pins).sort());
  assert.deepEqual(Object.keys(b).sort(), Object.keys(pins).sort());
  for (const a of r.artifacts) {
    assert.ok(Buffer.isBuffer(b[a.name]), 'artifact Buffer type'); assert.equal(a.bytes, pins[a.name][0], 'fixed extent');
    assert.equal(b[a.name].length, a.bytes, 'raw extent'); assert.equal(sha(b[a.name]), a.sha256, 'manifest digest');
  }
  const decoded = JSON.parse(b['cases.json']), stage = JSON.parse(b['stage.json']);
  assert.deepEqual(decoded, cases); assert.equal(decoded.length, n); flags(stage);
  assert.equal(sha(stage.code), stageSHA, 'fixed stage WGSL'); assert.equal(stage.manifest.outputStride, 80);
  let changedFields = 0, changedCoordinates = 0;
  for (let i = 0; i < n; i++) {
    const packed = Buffer.alloc(32), sample = decoded[i];
    sample.origin.forEach((v, lane) => packed.writeFloatLE(v, lane * 4)); packed.writeFloatLE(sample.parameter, 12);
    sample.direction.forEach((v, lane) => packed.writeFloatLE(v, 16 + lane * 4));
    assert.ok(packed.equals(b['inputs.bin'].subarray(i * 32, i * 32 + 32)), 'normal input packing');
    packed.writeFloatLE(sample.origin[1] + 16, 4);
    assert.ok(packed.equals(b['changed-inputs.bin'].subarray(i * 32, i * 32 + 32)), 'only origin-Y +16 input change');
    for (const name of ['normal.bin', 'changed.bin']) {
      for (let lane = 0; lane < 20; lane++) assert.ok(Number.isFinite(b[name].readFloatLE(i * 80 + lane * 4)), 'twenty finite lanes');
      for (const lane of [6, 7, 10, 11, 19]) assert.equal(b[name].readFloatLE(i * 80 + lane * 4), 0, 'zero pads');
      assert.ok(b[name].subarray(i * 80, i * 80 + 48).equals(old[name].subarray(i * 48, i * 48 + 48)), 'exact old48B prefix');
    }
    changedFields += Number(b['normal.bin'].readUInt32LE(i * 80 + 12) !== b['changed.bin'].readUInt32LE(i * 80 + 12));
    changedCoordinates += Number(!b['normal.bin'].subarray(i * 80 + 16, i * 80 + 24).equals(b['changed.bin'].subarray(i * 80 + 16, i * 80 + 24)));
  }
  assert.equal(changedFields, n); assert.equal(changedCoordinates, n); assert.equal(r.changedFields, n); assert.equal(r.changedCoordinates, n);
  for (const name of ['normal.bin', 'changed.bin']) {
    for (let at = n * 80; at < b[name].length; at += 4) assert.equal(b[name].readUInt32LE(at), poison, 'tail poison');
    const compact = Buffer.alloc((n + 4) * 48);
    for (let i = 0; i < n + 4; i++) b[name].copy(compact, i * 48, i * 80, i * 80 + 48);
    assert.ok(compact.equals(old[name]), 'compact old prefix including tails');
  }
  for (let at = 0; at < b['omitted.bin'].length; at += 4) assert.equal(b['omitted.bin'].readUInt32LE(at), poison, 'omitted poison');
  assert.deepEqual(r.geographicAnalysis, normalReplay, 'normal same-helper consistency');
  assert.deepEqual(r.changedGeographicAnalysis, changedReplay, 'changed same-helper consistency');
  for (const [name, [, pin]] of Object.entries(pins)) assert.equal(sha(b[name]), pin, 'fixed artifact pin: ' + name);
}
function mutate(edits) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of edits) { b[name] = Buffer.from(b[name]); edit(b[name]); Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) }); }
  return [r, b];
}
const word = (name, offset, value) => [name, b => { b.writeUInt32LE(value, offset); }];
function single(bytes) {
  const result = Buffer.alloc(5 * 80); bytes.copy(result, 0, 0, 80);
  for (let at = 80; at < result.length; at += 4) result.writeUInt32LE(poison, at);
  return result;
}

test('seven artifacts,80B ABI/prefixes/input controls and retained terminal guard are consistent', () => {
  verify(); assert.equal(guard.profilerExit, 0); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
  for (const key of ['observerCoordinates', 'observerSamples', 'observerGeography']) assert.equal(guard[key], true);
  assert.equal(guard.runMode, 'standalone-dawn-qa'); assert.equal(guard.backendLabels, false); flags(guard);
  assert.equal(Object.hasOwn(report, 'timestamps'), false); assert.equal(Object.hasOwn(report, 'gpuMs'), false);
});
test('one normal/changed helper replay each matches reports and independent radial min/max observations', () => {
  for (const [name, replay, expected] of [['normal.bin', normalReplay, [340.6034240722656, 6258.65869140625]],
    ['changed.bin', changedReplay, [346.859130859375, 6265.11181640625]]]) {
    assert.equal(replay.supported, n); assert.equal(replay.unresolved, 0); assert.equal(replay.compositionSupported, n); assert.equal(replay.compositionUnresolved, 0);
    for (const key of ['positionEscapes', 'directionEscapes', 'latitudeEscapes', 'longitudeEscapes', 'parentEscapes', 'compositionEscapes']) assert.equal(replay[key], 0);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) { const radial = buffers[name].readFloatLE(i * 80 + 72); lo = Math.min(lo, radial); hi = Math.max(hi, radial); }
    assert.deepEqual([lo, hi], expected); assert.equal(replay.minimumObservedRadial, lo); assert.equal(replay.maximumObservedRadial, hi);
    flags(replay); assert.match(replay.interpretation, /no radial envelope/); assert.equal(Object.hasOwn(replay, 'radialEscapes'), false);
  }
});
test('strict artifact membership/type/extent/digest checks reject substituted evidence', () => {
  const missing = structuredClone(report); missing.artifacts.pop(); assert.throws(() => verify(missing));
  for (const name of Object.keys(pins)) {
    assert.throws(() => verify(report, { ...buffers, [name]: new Uint8Array(buffers[name]) }), /Buffer type/);
    const r = structuredClone(report), b = { ...buffers, [name]: buffers[name].subarray(0, buffers[name].length - 4) };
    Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) }); assert.throws(() => verify(r, b), /extent/);
    const hash = structuredClone(report); hash.artifacts.find(a => a.name === name).sha256 = '0'.repeat(64); assert.throws(() => verify(hash), /digest/);
  }
});
test('rehashed direction/lat/lon/parent/radial/field mutants fail verification and single-case escape checks', () => {
  for (const [lane, key] of [[12, 'directionEscapes'], [15, 'latitudeEscapes'], [16, 'longitudeEscapes'],
    [17, 'parentEscapes'], [18, 'compositionEscapes'], [3, 'compositionEscapes']]) {
    const [r, b] = mutate([word('normal.bin', lane * 4, 0x4e6e6b28)]);
    assert.throws(() => verify(r, b), /fixed artifact pin|old48B prefix/);
    const diagnostic = analyzeGeographicReadback([cases[0]], single(b['normal.bin']), snapshot, frame);
    assert.ok(diagnostic[key] > 0, key); flags(diagnostic);
  }
});
test('pads/nonfinite/tail/omission/no-change and changed-input mutations reject without repeated full analysis', () => {
  for (const lane of [6, 7, 10, 11, 19]) assert.throws(() => verify(...mutate([word('normal.bin', lane * 4, 0x3f800000)])), /pads/);
  for (const lane of [3, 12, 18]) assert.throws(() => verify(...mutate([word('normal.bin', lane * 4, 0x7fc0a111)])), /finite/);
  for (const name of ['normal.bin', 'changed.bin']) assert.throws(() => verify(...mutate([word(name, buffers[name].length - 4, 0)])), /tail/);
  assert.throws(() => verify(...mutate([word('omitted.bin', 0, 0)])), /omitted/);
  assert.throws(() => verify(...mutate([['changed.bin', b => { buffers['normal.bin'].copy(b, 0, 0, 80); }]])), /old48B prefix/);
  assert.throws(() => verify(...mutate([['changed.bin', b => { buffers['normal.bin'].copy(b, 48, 48, 76); }]])), /fixed artifact pin/);
  assert.throws(() => verify(...mutate([word('changed-inputs.bin', 4, 0)])), /origin-Y/);
});
test('world frame, WGSL identity, summaries and acceptance metadata cannot forge consistency', () => {
  for (const edit of [r => { r.worldFrame.cameraHeight++; }, r => { r.stageSha256 = '0'.repeat(64); },
    r => { r.geographicAnalysis.parentEscapes = 1; }, r => { r.changedGeographicAnalysis.unresolved = 1; },
    r => { r.geographicAnalysis.minimumObservedRadial = 0; }, r => { r.geographicAnalysis.fieldCertificate = true; },
    r => { r.ok = false; }, r => { r.performanceAccepted = true; }]) {
    const r = structuredClone(report); edit(r); assert.throws(() => verify(r));
  }
  assert.throws(() => verify(...mutate([['stage.json', b => {
    const text = b.toString(); assert.ok(text.includes('sample.origin +')); Buffer.from(text.replace('sample.origin +', 'sample.origin -')).copy(b);
  }]])), /WGSL/);
});

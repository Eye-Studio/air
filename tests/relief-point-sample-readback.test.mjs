import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { replayPointSampleObserver } from '../tools/replay-relief-point-sample-observer.mjs';
import { analyzePointSampleReadback } from '../tools/relief-point-sample-observer.mjs';

// Retained-byte consistency, not new GPU execution or a full-field certificate.
const evidence = new URL('../docs/evidence/', import.meta.url);
const load = (path, max = 2 * 1024 * 1024) => gunzipSync(readFileSync(new URL(path, evidence)), { maxOutputLength: max });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = JSON.parse(readFileSync(new URL('relief-point-sample-envelope-20261107/gpu-report.json', evidence)));
const guard = JSON.parse(readFileSync(new URL('relief-point-sample-envelope-20261107/guard.json', evidence)));
const reanalysis = JSON.parse(readFileSync(new URL('relief-point-sample-envelope-20261107/reanalysis.json', evidence)));
const cpuRaw = load('relief-point-sample-envelope-20261107/cpu-report.json.gz', 8 * 1024 * 1024);
const cpu = JSON.parse(cpuRaw), n = 5334, poison = 0x7fc0a111;
const stageSHA = 'fc334a156dffd9119d05b1abe54a5279ee34a84b5dbc72a24edc78eea8b9e7cb';
const pins = {
  'inputs.bin': [170688, 'dd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370'],
  'cases.json': [1940808, 'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae'],
  'stage.json': [22456, 'd3523c79f9921505bd8668b1d1f98106a6f91a986d543e4a0bc9953ef3ac00fc'],
  'normal.bin': [256224, 'bfac9e15c7a1c38b5d059b30ea67017e6b3bd55e7c811ea4e4dc9f9e21c3eed3'],
  'changed-inputs.bin': [170688, 'c5b86debd406206d13eee0a71c83f070af80dc3390b0631273c1282039ad3574'],
  'changed.bin': [256224, '98bc0d262fd9ebbb54cc039f579f71b5e3e275cadc432d35855f75a084ff0e83'],
  'omitted.bin': [256224, '93bb660962385903175a8ba0804b388ab13b8ea04a297d5fb614a239cc2ca7f3'],
};
const sourcePins = {
  'relief-f32-blend.mjs': '79c605dd23d5bef596dd42894b34b79d0afdbc66ea5b7b593a4456de07709676',
  'relief-point-sample-envelope.mjs': '2d31c17dfdc76294de92602fba58a7f0c85fe4cc67985fb39985941e5986facc',
};
const buffers = Object.fromEntries(Object.keys(pins).map(name => [name, load(`relief-point-sample-envelope-20261107/${name}.gz`)]));
const old = Object.fromEntries(['normal.bin', 'changed.bin'].map(name => [name, load(`relief-point-coordinate-observer-20261107/${name}.gz`)]));
assert.equal(sha(old['normal.bin']), '28cbf7fd0c6bfb88ed1195c7252501d428cdccdda56c4b5548c5a98f57c63109');
assert.equal(sha(old['changed.bin']), '7681999dd7a4e55870999ef60ead242022e6ba45df763d2aac1123fe2e45285b');
const cohortRaw = load('relief-segment-cover-20261106/cohort.json.gz', 1024 * 1024);
assert.equal(sha(cohortRaw), 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d');
const cohort = JSON.parse(cohortRaw), cases = JSON.parse(buffers['cases.json']);
const field = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
assert.equal(field.length, 20635844); assert.equal(sha(field), '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
const floats = new Float32Array(field.length / 4);
for (let i = 0; i < floats.length; i++) floats[i] = field.readFloatLE(i * 4);
const snapshot = prepareCapturedHeightHierarchies(floats), source = snapshot.sources.actor;
assert.equal(snapshot.logicalSha256, '70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d');
const frameBytes = Buffer.alloc(128); source.frame.forEach((v, i) => frameBytes.writeFloatLE(v, i * 4));
assert.equal(sha(frameBytes), '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
// One full helper replay only; mutations below use cheap byte checks/single cases.
const replay = replayPointSampleObserver();
function flags(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (/Accepted$|Certificate$/.test(key) || key === 'canRejectRay') assert.equal(item, false, 'certificate/acceptance flag');
    else if (item && typeof item === 'object') flags(item);
  }
}
function verifyGpu(r = report, b = buffers) {
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []); assert.equal(r.samples, n); assert.equal(r.outputStride, 48);
  assert.equal(r.stageSha256, stageSHA); assert.equal(r.frameSha256, sha(frameBytes)); flags(r);
  assert.equal(r.artifacts.length, 7);
  assert.deepEqual(r.artifacts.map(a => a?.name).sort(), Object.keys(pins).sort());
  assert.deepEqual(Object.keys(b).sort(), Object.keys(pins).sort());
  for (const a of r.artifacts) {
    assert.ok(Buffer.isBuffer(b[a.name]), 'artifact Buffer type'); assert.equal(a.bytes, pins[a.name][0], 'fixed extent');
    assert.equal(b[a.name].length, a.bytes, 'raw extent'); assert.equal(sha(b[a.name]), a.sha256, 'manifest digest');
  }
  const decoded = JSON.parse(b['cases.json']), stage = JSON.parse(b['stage.json']);
  assert.deepEqual(decoded, cases); assert.equal(decoded.length, n);
  assert.equal(sha(stage.code), stageSHA, 'fixed WGSL pin'); flags(stage);
  assert.equal(stage.manifest.outputStride, 48);
  let changedFields = 0, changedCoordinates = 0;
  for (let i = 0; i < n; i++) {
    const sample = decoded[i], packed = Buffer.alloc(32);
    sample.origin.forEach((v, lane) => packed.writeFloatLE(v, lane * 4)); packed.writeFloatLE(sample.parameter, 12);
    sample.direction.forEach((v, lane) => packed.writeFloatLE(v, 16 + lane * 4));
    assert.ok(packed.equals(b['inputs.bin'].subarray(i * 32, i * 32 + 32)), 'normal input packing/padding');
    packed.writeFloatLE(sample.origin[1] + 16, 4);
    assert.ok(packed.equals(b['changed-inputs.bin'].subarray(i * 32, i * 32 + 32)), 'only origin-Y +16 input change');
    for (const name of ['normal.bin', 'changed.bin']) {
      for (let lane = 0; lane < 12; lane++) assert.ok(Number.isFinite(b[name].readFloatLE(i * 48 + lane * 4)), 'finite output');
      for (const lane of [6, 7, 10, 11]) assert.equal(b[name].readFloatLE(i * 48 + lane * 4), 0, 'zero output pads');
      assert.ok(b[name].subarray(i * 48, i * 48 + 32).equals(old[name].subarray(i * 32, i * 32 + 32)), 'exact old32B prefix');
    }
    changedFields += Number(b['normal.bin'].readUInt32LE(i * 48 + 12) !== b['changed.bin'].readUInt32LE(i * 48 + 12));
    changedCoordinates += Number(!b['normal.bin'].subarray(i * 48 + 16, i * 48 + 24).equals(b['changed.bin'].subarray(i * 48 + 16, i * 48 + 24)));
  }
  assert.equal(changedFields, n); assert.equal(changedCoordinates, n); assert.equal(r.changedFields, n); assert.equal(r.changedCoordinates, n);
  for (const name of ['normal.bin', 'changed.bin']) for (let at = n * 48; at < b[name].length; at += 4) assert.equal(b[name].readUInt32LE(at), poison, 'tail poison');
  for (let at = 0; at < b['omitted.bin'].length; at += 4) assert.equal(b['omitted.bin'].readUInt32LE(at), poison, 'omission poison');
  for (const [name, [, pin]] of Object.entries(pins)) assert.equal(sha(b[name]), pin, 'fixed byte pin: ' + name);
}
function verifyCpu(r = cpu) {
  flags(r); assert.equal(r.version, 3); assert.equal(r.logicalSha256, snapshot.logicalSha256);
  assert.deepEqual(r.sourcePins, sourcePins, 'fixed CPU source pins');
  for (const [name, pin] of Object.entries(sourcePins)) assert.equal(sha(readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')), pin, 'actual normalized source pin');
  const segmentIds = cohort.results.flatMap(row => row.cover.leaves.map((_, i) => [row.index, i]));
  for (const [kind, total, expectedSupported, expectedUnresolved] of [['points', n, n, 0], ['segments', 1136, 1116, 20]]) {
    const group = r[kind]; assert.equal(group.total, total); assert.equal(group.bounds.length, total, 'no dropped bounds');
    let supported = 0, unresolved = 0, outside = 0, angular = 0, ftz = 0, hWidth = 0, wWidth = 0, nodes = 0, reads = 0, fallbacks = 0;
    group.bounds.forEach((row, i) => {
      if (kind === 'points') { assert.equal(row.index, i); assert.equal(row.queryIndex, cases[i].queryIndex); }
      else assert.deepEqual([row.queryIndex, row.leafIndex], segmentIds[i], 'closed cohort leaf ordering');
      if (row.height === null) {
        unresolved++; assert.equal(row.weight, null); assert.ok(row.reason); assert.notEqual(row.operationTreeSupported, true);
        if (/atan2/.test(row.reason)) angular++; else if (/Negative subnormal/.test(row.reason)) ftz++; else assert.fail('unknown unresolved reason');
      } else {
        supported++; assert.equal(row.operationTreeSupported, true); assert.equal(row.reason, null);
        for (const a of [row.height, row.weight]) assert.ok(Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && a[0] <= a[1], 'finite supported bound');
        hWidth = Math.max(hWidth, row.height[1] - row.height[0]); wWidth = Math.max(wWidth, row.weight[1] - row.weight[0]);
        outside += Number(row.outsideOnly);
        if (row.outsideOnly) { assert.deepEqual(row.height, [0, 0]); assert.deepEqual(row.weight, [0, 0]); }
      }
      if (row.sourceRange) { nodes += row.sourceRange.visitedNodes; reads += row.sourceRange.sampleReads; fallbacks += Number(row.sourceRange.scope === 'global-budget-fallback'); }
    });
    assert.equal(supported, expectedSupported); assert.equal(unresolved, expectedUnresolved);
    assert.equal(group.supported, supported); assert.equal(group.unresolved, unresolved); assert.equal(group.outsideOnly, outside);
    assert.equal(group.maximumHeightWidth, hWidth); assert.equal(group.maximumWeightWidth, wWidth);
    assert.equal(group.visitedNodes, nodes); assert.equal(group.sampleReads, reads); assert.equal(group.globalBudgetFallbacks, fallbacks);
    if (kind === 'segments') { assert.equal(angular, 15); assert.equal(ftz, 5); }
  }
}
function mutate(edits) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of edits) { b[name] = Buffer.from(b[name]); edit(b[name]); Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) }); }
  return [r, b];
}
const word = (name, offset, value) => [name, bytes => { bytes.writeUInt32LE(value, offset); }];

test('retained wrapper result records explicit mode, terminal success, cleanup and unchanged policy', () => {
  assert.equal(guard.profilerExit, 0); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
  assert.equal(guard.observerCoordinates, true); assert.equal(guard.observerSamples, true);
  assert.equal(guard.runMode, 'standalone-dawn-qa'); assert.equal(guard.backendLabels, false);
  assert.equal(guard.clockPolicy, 'unaltered'); assert.ok(guard.seconds > 0 && guard.seconds < 120);
  for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'performanceAccepted']) assert.equal(guard[key], false);
});

test('seven pinned GPU artifacts and full CPU report preserve exact identities and record layouts', () => {
  assert.equal(cpuRaw.length, 7916211); assert.equal(sha(cpuRaw), 'd5397659f4cac8492d56520e9c0e22f7ba0a9ff816582ed6c4282dea886b12be');
  verifyGpu(); verifyCpu();
});
test('refined helper replay matches reanalysis, not the historical coarse-extrema GPU analysis', () => {
  assert.deepEqual(replay, reanalysis); flags(reanalysis);
  assert.equal(reanalysis.sourcePins['relief-point-sample-observer.mjs'], 'faa0f722f7826ca9a8cec11177b13605c620c886823f0a2961e0e136fd9477b9');
  assert.equal(sha(readFileSync(new URL('../tools/relief-point-sample-observer.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n')), reanalysis.sourcePins['relief-point-sample-observer.mjs']);
  for (const name of ['normal.bin', 'changed.bin']) {
    const result = replay.results[name]; assert.equal(result.changedPrefixRecords, 0);
    assert.equal(result.analysis.supported, n); assert.equal(result.analysis.unresolved, 0);
    assert.equal(result.analysis.heightEscapes, 0); assert.equal(result.analysis.weightEscapes, 0);
    assert.ok(result.analysis.maximumHeightWidth <= .000457763671875);
  }
  assert.equal(report.sampleAnalysis.maximumHeightWidth, 6.028594970703125);
  assert.notEqual(report.sampleAnalysis.maximumHeightWidth, reanalysis.results['normal.bin'].analysis.maximumHeightWidth);
});
test('artifact count/type/extent/digest mutants cannot substitute for fixed raw evidence', () => {
  const r = structuredClone(report); r.artifacts.pop(); assert.throws(() => verifyGpu(r));
  for (const name of Object.keys(pins)) {
    assert.throws(() => verifyGpu(report, { ...buffers, [name]: new Uint8Array(buffers[name]) }), /Buffer type/);
    const bad = structuredClone(report), b = { ...buffers, [name]: buffers[name].subarray(0, buffers[name].length - 4) };
    Object.assign(bad.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
    assert.throws(() => verifyGpu(bad, b), /extent/);
    bad.artifacts.find(a => a.name === name).bytes = pins[name][0];
    assert.throws(() => verifyGpu(bad, b), /extent/);
  }
});
test('rehashed wrong point height/weight reject and single-case refined analysis catches actual escapes', () => {
  for (const [lane, escape] of [[8, 'heightEscapes'], [9, 'weightEscapes']]) {
    const [r, b] = mutate([word('normal.bin', lane * 4, 0x4e6e6b28)]);
    assert.throws(() => verifyGpu(r, b), /fixed byte pin/);
    const single = Buffer.alloc(5 * 48); b['normal.bin'].copy(single, 0, 0, 48);
    for (let at = 48; at < single.length; at += 4) single.writeUInt32LE(poison, at);
    assert.equal(analyzePointSampleReadback(1, single, source)[escape], 1);
  }
  assert.throws(() => verifyGpu(...mutate([word('normal.bin', 32, 0x7fc0a111)])), /finite/);
});
test('rehashed pad/tail/omission/no-change controls remain fail closed', () => {
  for (const lane of [6, 7, 10, 11]) assert.throws(() => verifyGpu(...mutate([word('normal.bin', lane * 4, 0x3f800000)])), /pads/);
  for (const name of ['normal.bin', 'changed.bin']) assert.throws(() => verifyGpu(...mutate([word(name, buffers[name].length - 4, 0)])), /tail/);
  assert.throws(() => verifyGpu(...mutate([word('omitted.bin', 0, 0)])), /omission/);
  assert.throws(() => verifyGpu(...mutate([['changed.bin', b => { buffers['normal.bin'].copy(b, 0, 0, 48); }]])), /old32B/);
  assert.throws(() => verifyGpu(...mutate([['changed.bin', b => { buffers['normal.bin'].copy(b, 32, 32, 40); }]])), /fixed byte pin/);
  assert.throws(() => verifyGpu(...mutate([word('changed-inputs.bin', 4, 0)])), /origin-Y/);
});
test('null bounds cannot disappear or become supported and source/identity/acceptance claims cannot drift', () => {
  for (const edit of [r => r.segments.bounds.splice(r.segments.bounds.findIndex(b => b.height === null), 1),
    r => { const b = r.segments.bounds.find(b => b.height === null); b.height = [0, 0]; b.weight = [0, 0]; b.operationTreeSupported = true; },
    r => { r.sourcePins['relief-point-sample-envelope.mjs'] = '0'.repeat(64); }, r => { r.fieldCertificate = true; },
    r => { r.points.supported--; }, r => { r.segments.unresolved--; }]) {
    const copy = structuredClone(cpu); edit(copy); assert.throws(() => verifyCpu(copy));
  }
  for (const edit of [r => { r.stageSha256 = '0'.repeat(64); }, r => { r.performanceAccepted = true; }]) {
    const copy = structuredClone(report); edit(copy); assert.throws(() => verifyGpu(copy));
  }
});

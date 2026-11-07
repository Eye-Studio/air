import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReliefWorldDomainStage as build } from '../tools/relief-world-domain-stage.mjs';
const frame = () => { const f = new Float32Array(32); f[3] = 6371000; f[7] = f[11] = 513; f[15] = 32; f[18] = 200000; f[19] = -200000; return f; };
test('standalone world input/output ABI and copied frame do not use observed coordinates', () => {
  const f = frame(), stage = build(f); f[3] = 1;
  assert.equal(stage.manifest.frame[3], 6371000); assert.equal(stage.manifest.inputStride, 32); assert.equal(stage.manifest.outputStride, 48);
  assert.deepEqual(stage.bindGroups[0].entries.map(e => e.binding), [0, 1, 2]);
  assert.equal(stage.bindGroups[0].entries[2].buffer.minBindingSize, 128);
  assert.match(stage.code, /origin: vec3f, minimumT: f32, direction: vec3f, maximumT: f32/);
  assert.doesNotMatch(stage.code, /observedRadial|qaCoreQueries|textureSample/);
  const other = frame(); other[3] += 1; other[16] = 64;
  assert.equal(build(other).code, stage.code);
  assert.notDeepEqual(build(other).manifest.frame, stage.manifest.frame);
});
test('projection encloses primitive and oracle errors separately with fail-closed domains', () => {
  const source = build(frame()).code;
  for (const text of ['qaDDown', 'qaDUp', 'qaDRange', 'qaDDot', 'qaDValid=false', 'h.x<=0.0',
    'qaDWiden(qaDWiden(observed,8192.0),4096.0)', 'qaDWiden(qaDWiden(observed,6.0),3.0)',
    'qaDWiden(qaDWiden(inverse,4.0),2.0)', '0x00800000u', 'arrayLength(&qaWorldInputs)', 'sample.maximumT<sample.minimumT']) assert.ok(source.includes(text), text);
  assert.ok(source.indexOf('if (id>=min(') < source.indexOf('let sample=qaWorldInputs[id]'));
});
test('malformed frames reject and all clearance/portability/performance claims stay false', () => {
  for (const f of [null, [], Array(32), new Float32Array(new SharedArrayBuffer(128)), Object.freeze([...frame()].map((v, i) => i === 3 ? .1 : v))]) assert.throws(() => build(f));
  const manifest = build(frame()).manifest;
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted', 'arbitraryReassociationSupported']) assert.equal(manifest[key], false);
});
test('both exact minNormal signs take a real outward step after a near-half-ULP product', () => {
  const a = Math.fround(2 ** -63 * (1 + 2 ** -23)), b = Math.fround(2 ** -63 * (1 - 2 ** -24));
  const product = 8388609n * 16777215n, boundary = 1n << 47n;
  assert.ok(product > boundary && product < boundary + (1n << 23n));
  assert.equal(Math.fround(a * b), 2 ** -126); assert.equal(Math.fround(-a * b), -(2 ** -126));
  const source = build(frame()).code;
  assert.doesNotMatch(source, /magnitude <= 0x00800000u/);
  assert.match(source, /magnitude == 0x00800000u && \(bits & 0x80000000u\) == 0u/);
  assert.match(source, /magnitude == 0x00800000u && \(bits & 0x80000000u\) != 0u/);
});

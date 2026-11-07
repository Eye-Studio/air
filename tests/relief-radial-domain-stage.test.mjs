import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReliefWorldDomainStage } from '../tools/relief-world-domain-stage.mjs';
import { buildReliefRadialDomainStage as build } from '../tools/relief-radial-domain-stage.mjs';
const frame = () => { const f = new Float32Array(32); f[3] = 6371000; f[7] = f[11] = 513; f[15] = 32; return f; };
test('extended ABI preserves base factory and uses two frame buffers without baking values', () => {
  const f = frame(), base = buildReliefWorldDomainStage(f), stage = build(f);
  assert.equal(base.manifest.outputStride, 48); assert.equal(stage.manifest.outputStride, 64); assert.equal(stage.manifest.radialOffset, 48);
  assert.deepEqual(stage.bindGroups[0].entries.map(e => [e.binding, e.buffer.minBindingSize]), [[0, 32], [1, 64], [2, 128], [3, 32]]);
  f[16] = 64; assert.equal(build(f).code, stage.code);
  assert.match(stage.code, /struct QaRadialFrame \{ cameraHeight: vec4f, bodyRadius: vec4f/);
  assert.doesNotMatch(stage.code, /observedRadial:|CPU radial/);
});
test('correlated coefficients, rounding and independent fallback are retained', () => {
  const source = build(frame()).code;
  for (const marker of ['qaREDot', 'qaREMul', 'qaRESub', 'qaRCoreRange(A,B,C)', 'qaRTransform', 'numeratorError', 'squareError', 'rootShift', 'denominatorError', 'finalError',
    'start[i]=', 'travel[i]=', 'qaDValid=true;', 'br.w!=qaWorldFrame.words[0].w']) assert.ok(source.includes(marker), marker);
  assert.ok(source.indexOf('qaRadialDomain(sample,position)') < source.indexOf('let q=array'));
  assert.match(source, /if \(a>0\.0 && b<0\.0\)/);
  assert.doesNotMatch(source, /b>-2\.0\*a/);
});
test('no clearance, ordinary activation, arbitrary-reassociation or performance admission', () => {
  const manifest = build(frame()).manifest;
  assert.equal(manifest.rayParameterCorrelationRetained, true);
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted', 'arbitraryReassociationSupported', 'completeFieldAccepted']) assert.equal(manifest[key], false);
  assert.throws(() => build(new Float32Array(3)));
});

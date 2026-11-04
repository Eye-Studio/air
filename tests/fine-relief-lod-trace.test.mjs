import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFineReliefLodTraceWGSL } from '../shaders/webgpu/fine-relief-lod-trace.mjs';
import { createFineReliefLodGeographicSamplingWGSL } from '../shaders/webgpu/fine-relief-lod-sampling.mjs';

test('selected trace is binding free and uses the existing stable world/shell arithmetic', () => {
  const source = createFineReliefLodTraceWGSL();
  assert.doesNotMatch(source, /@group|@binding/);
  assert.match(source, /fn fineTraceAltitude\(pos: vec3f\)/);
  assert.match(source, /camH \* \(2\.0 \* R \+ camH\) \+ tt/);
  assert.match(source, /let t1 = c \/ q/);
  assert.match(source, /fineTraceSurfaceGeographicSample\(ll\)/);
  assert.doesNotMatch(source, /globalRelief\[/);
});

test('selected trace validates header once and retains explicit unsupported/exhausted statuses', () => {
  const source = createFineReliefLodTraceWGSL();
  assert.equal((source.match(/fineTraceSurfaceHeaderOk\(\)/g) || []).length, 2, 'declaration plus trace entry validation');
  assert.match(source, /return vec4f\(-1\.0,3\.0,queries,0\.0\)/);
  assert.match(source, /if\(f\.x<0\.0\).*vec4f\(-1\.0,0\.0/);
  assert.match(source, /inner\.x>=t && inner\.x<next/);
  assert.match(source, /bitcast<f32>\(bitcast<u32>\(sumRadius\)\+1u\)/);
  assert.match(source, /abs\(closest-outerRadius\)<=shellGuard/);
  assert.match(source, /abs\(t\)\*speed\*1e-6/);
  assert.match(source, /abs\(next\)\*speed\*1e-6/);
  assert.match(source, /abs\(f\.x\)\+abs\(q\.x\)<=rate\*\(next-t\)\*1\.00001/);
});

test('generator identifiers and bounded compile-time work contract are explicit', () => {
  const source = createFineReliefLodTraceWGSL({ storageName: 'sourceA', prefix: 'traceA', maxSteps: 17 });
  assert.match(source, /fn traceATrace\(/); assert.match(source, /i<17;/); assert.match(source, /sourceA\[/);
  for (const options of [{ prefix: 'x;bad' }, { storageName: '9bad' }, { maxSteps: 0 }, { maxSteps: 1025 }, { maxSteps: 2.5 }]) {
    assert.throws(() => createFineReliefLodTraceWGSL(options), TypeError);
  }
});

test('ordinary sampler defaults still validate header and unchecked use requires explicit boolean', () => {
  const checked = createFineReliefLodGeographicSamplingWGSL();
  assert.equal(checked, createFineReliefLodGeographicSamplingWGSL({ headerValidated: false }));
  assert.equal((checked.match(/fineLodHeaderOk\(\)/g) || []).length, 3);
  const unchecked = createFineReliefLodGeographicSamplingWGSL({ headerValidated: true });
  assert.equal((unchecked.match(/fineLodHeaderOk\(\)/g) || []).length, 1);
  assert.throws(() => createFineReliefLodGeographicSamplingWGSL({ headerValidated: 'yes' }), TypeError);
});

test('shared intersection registry can be generated under the module host without window', () => {
  assert.equal(typeof globalThis.window, 'undefined');
  const chunks = globalThis.EngineShaderChunks.webgpuRay;
  assert.match(chunks.createRayIntersectionsWGSL(), /fn intersectGravityBodyShellRange\(/);
  assert.match(chunks.createRayIntersectionsWGSL({ globalRelief: true }), /fn intersectGlobalReliefDistance\(/);
  for (const [options, hash] of [[{}, '7138c4fdb075b78c86c8bccdc44a261c3c1c26f3ec6dc9ac3ffafdd25d42726d'],
    [{ globalRelief: true }, 'd820c35c8c516368e20912b76b225c2657c33e26a052fbeae2839d10c171398a'],
    [{ worldGeometry: false }, '74c1c668b04835df628ab9007651d748a7b8cd99d2746729734c1a352e2f7ac0']]) {
    assert.equal(createHash('sha256').update(chunks.createRayIntersectionsWGSL(options)).digest('hex'), hash,
      'registration portability must not change existing WGSL');
  }
});

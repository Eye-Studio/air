import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineReliefLodRenderWGSL } from '../shaders/webgpu/fine-relief-lod-render.mjs';
import { createFineReliefLodTraceWGSL } from '../shaders/webgpu/fine-relief-lod-trace.mjs';

test('normal experiment preserves the existing trace expansion as an exact prefix', () => {
  const source = createFineReliefLodRenderWGSL();
  assert.ok(source.startsWith(createFineReliefLodTraceWGSL()));
  assert.doesNotMatch(source, /@binding|@group/);
});

test('v1 normal policy preserves canonical epsilon operation order and positive field-gradient signs', () => {
  const source = createFineReliefLodRenderWGSL();
  assert.match(source, /let cellAng=3\.14159265\/max\(gridHeight,2\.0\)/);
  assert.match(source, /let eps=max\(uGravityBodyRadius\(\)\*cellAng,1\.0\)/);
  assert.match(source, /east\*\(\(e\.x-w\.x\)\*inv\)\+north\*\(\(n\.x-s\.x\)\*inv\)\+direction/);
  assert.match(source, /select\(lodHeights\[3\],10800\.0,weight>0\.0\)/);
});

test('standalone normal validates source and all four field samples before returning a normal', () => {
  const source = createFineReliefLodRenderWGSL({ storageName: 'heightA', prefix: 'fieldA' });
  const normal = source.slice(source.indexOf('fn fieldANormal('));
  assert.match(normal, /if\(!fieldAConfigOk\(cfg\)\)/);
  assert.equal((normal.match(/fieldAField\(/g) || []).length, 4);
  assert.match(normal, /e\.y<0\.5\|\|w\.y<0\.5\|\|n\.y<0\.5\|\|s\.y<0\.5/);
  assert.match(normal, /fieldASurfaceFinite\(normal\.z\)/);
  assert.throws(() => createFineReliefLodRenderWGSL({ prefix: ';bad' }), TypeError);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withRasterPrimaryTerrain } from '../shaders/webgpu/primary-terrain-authority.mjs';

test('actual primary ownership GPU input is reproducible while visual/performance gates stay open',async()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/rocket-terrain-authority-20261113/gpu.zip',import.meta.url)));
  const read=n=>{assert.ok(files[n],n);return Buffer.from(files[n]);},json=n=>JSON.parse(read(n));
  const owner=json('owner.json'),qualification=json('qualification.json'),terrain=json('probe/terrain-primary.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(qualification.executionPassed,true);assert.equal(qualification.visualAccepted,false);
  assert.equal(qualification.performanceAccepted,false);assert.equal(terrain.scalarRetained,false);
  assert.equal(terrain.secondaryScalarRetained,true);
  const h=await loadRayTransport('glass'),range=h.builder.functionRange;
  const canonical=range(h.ray.createRayIntersectionsWGSL({worldGeometry:true,globalRelief:true}),'intersectGravityBodyHit').text;
  const original=read('probe/terrain-authority-original.wgsl').toString();
  assert.equal(withRasterPrimaryTerrain(original,range,canonical),read('probe/terrain-authority-primary.wgsl').toString());
  assert.ok(json('probe/report.json').gpu.medianMs>0);
});

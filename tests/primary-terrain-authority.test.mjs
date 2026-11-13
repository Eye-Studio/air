import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withRasterPrimaryTerrain } from '../shaders/webgpu/primary-terrain-authority.mjs';
const h=await loadRayTransport('glass'),range=h.builder.functionRange;
const source=h.manifest.buildRayPassWGSL(h.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false});
const canonicalBody=range(h.ray.createRayIntersectionsWGSL({worldGeometry:true,globalRelief:true}),'intersectGravityBodyHit').text;

test('QA authority omits one local visible intersection but preserves distant masking and secondary code',()=>{
  const changed=withRasterPrimaryTerrain(source,range,canonicalBody),old=range(source,'intersectGravityBodyHit').text;
  const body=range(changed,'intersectGravityBodyHit').text;
  assert.match(body,/let terrain = vec4f\(-1.0\)/);
  assert.match(body,/gravityBodySphereRootMasked/);assert.match(body,/intersectGlobalRelief/);
  assert.equal(changed.replace(body,old),source);
  for(const name of ['intersectTerrainPatch','gravityBodySphereRootMasked'])
    assert.equal(range(changed,name).text,range(source,name).text);
  assert.throws(()=>withRasterPrimaryTerrain(changed,range,canonicalBody),/Exclusive/);
  assert.throws(()=>withRasterPrimaryTerrain(source.replace('fn traceMain(', 'fn otherMain('),range,canonicalBody),/Exclusive/);
  assert.throws(()=>withRasterPrimaryTerrain(source,range,canonicalBody+' '),/Complete canonical/);
});

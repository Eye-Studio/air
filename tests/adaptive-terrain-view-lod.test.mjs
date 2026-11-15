import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createTerrainProjectedError} from '../engine/world/terrain-projected-error.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {describeAdaptiveReliefRhiPatch} from '../tools/helpers/adaptive-relief-rhi-patch.mjs';
import {createTerrainSurfacePublication} from '../rhi/terrain-surface-publication.mjs';
const bytes=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(bytes).digest('hex'),'b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5');
const files=unzipSync(bytes),json=n=>JSON.parse(Buffer.from(files['probe/'+n]));
const metadata=json('fixture.json'),settings=json('input-settings.json'),view=JSON.parse(readFileSync(new URL('../docs/evidence/adaptive-terrain-view-lod-20261115.json',import.meta.url))).view;
const packet=new Float32Array(Uint8Array.from(files['probe/global-relief.bin']).buffer),u=new Float32Array(124),vec=p=>[p.x,p.y,p.z];
u.set(vec(settings.view.camPos),4);u.set(vec(settings.view.bodyCenter),56);u[59]=settings.view.cameraHeight;
u[89]=settings.frame.gravityBodyRadius??metadata.radius;u.set(vec(settings.view.camForward),72);
const options=describeAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet}});
const result=prepareAdaptivePackedReliefTile({...options,surface:createPackedReliefSurface(packet),triangleErrorLimit:createTerrainProjectedError(view)});
test('actual view LOD completes all retained holdouts within unchanged total caps, with a distinct status',()=>{
  const receipt=JSON.parse(readFileSync(new URL('../docs/evidence/adaptive-terrain-view-lod-20261115.json',import.meta.url)));
  assert.deepEqual(JSON.parse(JSON.stringify({...result,tile:{metadata:result.tile.metadata}})),receipt.result);
  assert.equal(result.status,'sampled-local-target-met');assert.equal(result.totalSampleCalls,198623);
  assert.equal(result.tile.metadata.triangleCount,13678);assert.equal(result.validation.samples,41034);
  assert.equal(result.validation.aboveTarget,0);assert.ok(result.validation.maxNormalizedResidual<1);
  assert.equal(result.tile.metadata.minimumLimitTriangles,10610);
  assert.equal(result.tile.triangleErrorLimits.length,13678);assert.equal(result.runtimeAdmitted,false);
});
test('variable-error refinement remains conforming over the entire same tile',()=>{
  const tile=result.tile,edges=new Map(),uv=tile.parameterCoordinates,ids=tile.mesh.indices;let area=0;
  for(let i=0;i<ids.length;i+=3){
    const[a,b,c]=ids.subarray(i,i+3),cross=(uv[b*2]-uv[a*2])*(uv[c*2+1]-uv[a*2+1])-(uv[b*2+1]-uv[a*2+1])*(uv[c*2]-uv[a*2]);
    assert.ok(cross<0);area-=cross/2;
    for(let k=0;k<3;k++){const x=ids[i+k],y=ids[i+(k+1)%3],key=x<y?x+':'+y:y+':'+x;edges.set(key,(edges.get(key)??0)+1);}
  }
  assert.ok(Math.abs(area-1)<1e-12);
  for(const[key,count]of edges){const[a,b]=key.split(':').map(Number),boundary=[0,1].some(k=>[0,1].some(v=>uv[a*2+k]===v&&uv[b*2+k]===v));
    assert.equal(count,boundary?1:2);}
});
test('existing uniform-precision GPU publication rejects view-specific status',()=>{
  let calls=0;const owner=createTerrainSurfacePublication({}, {createSurface:()=>{calls++;}});
  assert.throws(()=>owner.stage({generation:1,result}),/qualified/);assert.equal(calls,0);owner.dispose();
});

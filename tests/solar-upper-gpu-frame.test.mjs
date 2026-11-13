import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {measureSolarUpperGridTightness} from '../tools/solar-upper-grid-tightness.mjs';
const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
test('upper bounds can use the exact rounded GPU body frame rather than a different F64 origin',()=>{
  const observed=archive('solar-history-observed-view-20261113');
  const witness=archive('solar-root-witness-20261113');
  const u=Buffer.from(witness['uniforms.bin']);
  const bodyCenter=[0,1,2].map(k=>u.readFloatLE((56+k)*4));
  const originalOrigin=[0,-3881517.9815081526,5864852.102939712];
  const originalLocal=[0,-6371000,0].map((v,k)=>v-originalOrigin[k]);
  const delta=bodyCenter.map((v,k)=>v-originalLocal[k]);
  const mismatch=Math.hypot(...delta);
  assert.ok(mismatch>.1&&mismatch<.11,'Retain the actual cross-frame mismatch, not a false exact-match claim');
  const raw=Buffer.from(witness['enabled-output.bin']);
  const sunDirection=[0,1,2].map(k=>raw.readFloatLE(48+k*4));
  const geometry={bodyRadius:u.readFloatLE(89*4),bodyCenter,renderOrigin:[0,0,0]};
  const result=measureSolarUpperGridTightness(observed['global-relief.bin'],{geometry,sunDirection});
  assert.deepEqual(result.geometry,geometry);
  assert.deepEqual(result.gridOptions.coordinateOrigin,[0,0,0]);
  assert.deepEqual(result.sunDirection,sunDirection);
  for(const receiver of result.receivers){
    const radius=Math.hypot(...receiver.position.map((v,k)=>v-bodyCenter[k]));
    assert.ok(Math.abs(radius-geometry.bodyRadius-receiver.height)<1e-8);
  }
  assert.equal(result.sourceCoverageCertified,false);assert.equal(result.gpuCertified,false);
  assert.equal(result.variants[2].counts.find(r=>r.height===450).clear,25);
});

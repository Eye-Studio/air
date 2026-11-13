import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {measureSolarUpperGridTightness} from '../tools/solar-upper-grid-tightness.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarUpperCanonicalProbe} from '../tools/helpers/solar-upper-canonical-probe.mjs';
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

test('exact-frame GPU evidence preserves its actual frame and completed root controls',async()=>{
  const a=archive('solar-exact-frame-20261113'),original=archive('solar-ablation-observed-20261113');
  const metadata=JSON.parse(Buffer.from(a['exact-frame.json']));
  const uniforms=Buffer.from(a['uniforms.bin']),input=Buffer.from(a['queries-input.bin']);
  assert.deepEqual(metadata.geometry.bodyCenter,[0,1,2].map(k=>uniforms.readFloatLE((56+k)*4)));
  assert.deepEqual(metadata.geometry.renderOrigin,[0,0,0]);
  assert.equal(metadata.geometry.bodyRadius,uniforms.readFloatLE(89*4));
  const h=await loadRayTransport('direct');
  assert.equal(Buffer.from(a['probe.wgsl']).toString(),buildSolarUpperCanonicalProbe(
    Buffer.from(original['ablation-canonical.wgsl']).toString(),h.window.EngineWgslModuleSelector,{count:175,witness:true}));
  const report=JSON.parse(Buffer.from(a['result.json']));
  assert.equal(report.exactFrame,true);assert.equal(report.controlsPassed,true);assert.deepEqual(report.errors,[]);
  for(const name of ['enabled','disabled-field']){
    const raw=Buffer.from(a[name+'-output.bin']);let clear=0;
    for(let i=0;i<175;i++){
      const o=i*64;
      assert.deepEqual(raw.subarray(o,o+16),input.subarray(o,o+16));
      assert.equal(raw.readUInt32LE(o+24),i);assert.equal(raw.readUInt32LE(o+28),0x534f4c52);
      assert.equal(raw.readUInt32LE(o+44),0x5749544e);
      assert.equal(raw.readUInt32LE(o+32),name==='enabled'?(i<150?8:6):0);
      assert.equal(raw.readFloatLE(o+20)>0,name==='enabled'&&i>=150);
      assert.deepEqual([0,1,2].map(k=>raw.readFloatLE(o+48+k*4)),metadata.sunDirection);
      clear+=raw.readUInt32LE(o+16);
    }
    assert.equal(clear,100);assert.deepEqual(raw.subarray(175*64),input.subarray(175*64));
  }
  assert.equal(report.gpuCertified,false);assert.equal(report.sourceCoverageCertified,false);
});

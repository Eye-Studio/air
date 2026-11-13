import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarUpperCanonicalProbe} from '../tools/helpers/solar-upper-canonical-probe.mjs';
const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
test('root witness authenticates completed misses and preserves all prior GPU results',async()=>{
  const a=archive('solar-root-witness-20261113'),prior=archive('solar-upper-canonical-controls-20261113');
  const original=archive('solar-ablation-observed-20261113');
  const h=await loadRayTransport('direct');
  assert.equal(Buffer.from(a['probe.wgsl']).toString(),buildSolarUpperCanonicalProbe(
    Buffer.from(original['ablation-canonical.wgsl']).toString(),h.window.EngineWgslModuleSelector,{count:175,witness:true}));
  const report=JSON.parse(Buffer.from(a['result.json']));
  assert.deepEqual(report.errors,[]);assert.equal(report.controlsPassed,true);
  assert.equal(report.sourceCoverageCertified,false);assert.equal(report.gpuCertified,false);
  const input=Buffer.from(a['queries-input.bin']);
  for(const name of ['enabled','disabled-field']){
    const raw=Buffer.from(a[name+'-output.bin']),old=Buffer.from(prior[name+'-output.bin']);
    let clear=0,hits=0;
    for(let i=0;i<175;i++){
      const o=i*64;
      assert.deepEqual(raw.subarray(o,o+32),old.subarray(i*32,i*32+32));
      assert.equal(raw.readUInt32LE(o+44),0x5749544e);
      const reason=raw.readUInt32LE(o+32);
      if(name==='enabled')assert.equal(reason,i<150?8:6);
      else assert.equal(reason,0); // Root is bypassed when relief is disabled.
      if(raw.readUInt32LE(o+16)) {clear++;if(name==='enabled')assert.equal(reason,8);}
      if(raw.readFloatLE(o+20)>0)hits++;
      assert.deepEqual([0,1,2].map(k=>raw.readFloatLE(o+48+k*4)),[-0.8783020973205566,0.4694715738296509,0.0904536321759224]);
    }
    assert.equal(clear,100);assert.equal(hits,name==='enabled'?25:0);
    assert.deepEqual(raw.subarray(175*64),input.subarray(175*64));
  }
});

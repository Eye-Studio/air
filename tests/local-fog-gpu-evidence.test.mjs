import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createLocalFogVolume,fogRayLocal,localFogOpticalDepth} from '../engine/world/local-fog-volume.mjs';
import {createLocalFogVolumeWGSL} from '../shaders/webgpu/local-fog-volume.mjs';
const root=new URL('../docs/evidence/local-fog-volume-20261108/',import.meta.url);

test('retained local fog function executes actual rebased/normalized rays with CPU agreement, not scene acceptance',async()=>{
  const report=JSON.parse(await readFile(new URL('report.json',root),'utf8'));
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  const files={};for(const [name,pin]of Object.entries(report.pins)){
    const b=await readFile(new URL(name,root));assert.equal(b.length,pin.bytes);
    assert.equal(createHash('sha256').update(b).digest('hex'),pin.sha256);files[name]=b;
  }
  assert.ok(files['executed.wgsl'].toString().startsWith(createLocalFogVolumeWGSL()));
  const cases=JSON.parse(files['cases.json']),input=files['inputs.bin'],out=files['outputs.bin'];
  assert.equal(cases.length,512);let maxTau=0,maxTransmission=0;
  for(let i=0;i<cases.length;i++){
    const c=cases[i],volume=createLocalFogVolume({center:c.center,radii:[100,30,120],coreRadius:c.coreRadius});
    const local=fogRayLocal(volume,c.origin,c.direction),tau=localFogOpticalDepth(volume,c.origin,c.direction,c.distance);
    assert.equal(tau,c.expectedTau);
    for(let k=0;k<3;k++){
      assert.equal(input.readFloatLE(i*48+k*4),Math.fround(local.origin[k]));
      assert.equal(input.readFloatLE(i*48+16+k*4),Math.fround(local.direction[k]));
    }
    const a=Math.abs(out.readFloatLE(i*16)-tau),b=Math.abs(out.readFloatLE(i*16+4)-Math.exp(-tau));
    assert.ok(a<.0004&&b<.00002);maxTau=Math.max(maxTau,a);maxTransmission=Math.max(maxTransmission,b);
    assert.equal(out.readFloatLE(i*16+8),i);assert.equal(out.readFloatLE(i*16+12),1);
  }
  assert.equal(maxTau,report.maxTauError);assert.equal(maxTransmission,report.maxTransmissionError);
  assert.match(report.scope,/no forest scene/);
});

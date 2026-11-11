import assert from 'node:assert/strict';
import vm from 'node:vm';
import {boundPointRayCoordinates} from '../engine/world/point-ray-coordinate-envelope.mjs';

export function verifyPointCoordinateEnvelope(read,{selectorSource,canonicalSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.equal(r.adapter.vendor,'nvidia');assert.equal(r.resourcesDestroyed,3);assert.deepEqual(r.errors,[]);
  const contexts=json('probe/contexts.json'),cases=json('probe/cases.json'),input=read('probe/input.bin'),actual=read('probe/actual.bin');
  assert.equal(contexts.length,2186);assert.equal(cases.length,10930);assert.equal(input.length,10930*176);assert.equal(actual.length,10930*16);
  let bounded=0,unknown=0;
  for(const c of contexts)assert.deepEqual(c.bound,boundPointRayCoordinates({...c,frame:new Float32Array(c.frame)}));
  for(let i=0;i<cases.length;i++){
    const c=cases[i];assert.equal(c.context,Math.floor(i/5));const v=contexts[c.context];
    assert.equal(c.t,Math.fround(v.t0+(v.t1-v.t0)*[0,.13,.5,.81,1][i%5]));
    const expected=[...v.frame,...v.origin,0,...v.direction,0,c.t,0,0,0];assert.equal(expected.length,44);
    for(let j=0;j<44;j++)assert.equal(input.readFloatLE(i*176+j*4),expected[j]);
    const x=actual.readFloatLE(i*16),y=actual.readFloatLE(i*16+4);assert.ok(Number.isFinite(x)&&Number.isFinite(y));
    assert.equal(actual.readFloatLE(i*16+8),c.t);assert.equal(actual.readFloatLE(i*16+12),1);
    if(v.bound.status==='unknown'){unknown++;continue;}bounded++;
    const b=v.bound;assert.equal(b.gpuCertified,false);assert.ok(b.x.min<=x&&x<=b.x.max&&b.y.min<=y&&y<=b.y.max);
    assert.ok(b.texels.x0<=Math.floor(x)&&b.texels.x1>Math.floor(x)+1&&b.texels.y0<=Math.floor(y)&&b.texels.y1>Math.floor(y)+1);
  }
  assert.equal(bounded,10920);assert.equal(unknown,10);assert.equal(bounded,r.boundedSamples);assert.equal(unknown,r.unknownSamples);
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  assert.equal(selector.functionRange(read('probe/shader.wgsl').toString(),'pointHeightCoordinate').text,selector.functionRange(canonicalSource,'pointHeightCoordinate').text);
  return {contexts:2186,boundedSamples:bounded,unknownSamples:unknown,scope:r.scope};
}

import assert from 'node:assert/strict';
import vm from 'node:vm';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {radialAltitudeBoundsWgsl} from '../shaders/webgpu/radial-altitude-bounds.mjs';
export function radialGpuBoundsFixture(contexts){
  assert.equal(contexts.length,2462);
  const rows=contexts.map(c=>({...c,time:interval(c.t0,c.t1),samples:[0,.13,.5,.81,1].map(a=>Math.fround(c.t0+(c.t1-c.t0)*a))}));
  const input=new Float32Array(rows.length*20);
  rows.forEach((c,i)=>input.set([...c.origin,0,...c.direction,0,c.time.min,c.time.max,0,0,...c.samples.slice(0,4),c.samples[4],0,0,0],i*20));
  return{rows,input:Buffer.from(input.buffer)};
}
export function radialGpuBoundsShader(canonical,selector){
  const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  return canonical.match(/struct FrameUniforms \{[\s\S]*?\n\};/)[0]+'\n'+
    ['uCamPos','uBodyCenter','uCameraHeight','uGravityBodyRadius','globalReliefRadialAltitude'].map(n=>range(canonical,n).text).join('\n')+f32IntervalCoreWgsl+radialAltitudeBoundsWgsl+`
@group(0) @binding(0) var<uniform> u:FrameUniforms;
struct Case { ro:vec4f,rd:vec4f,time:vec4f,samples0:vec4f,samples1:vec4f, }
struct Output { bound:vec4f,actual:array<vec4f,5>, }
@group(0) @binding(1) var<storage,read> cases:array<Case>;
@group(0) @binding(2) var<storage,read_write> outputs:array<Output>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  let b=airRadialAltitudeBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),c.ro.xyz,c.rd.xyz,c.time.xy);
  outputs[gid.x].bound=vec4f(b,0.0,1.0);
  let times=array<f32,5>(c.samples0.x,c.samples0.y,c.samples0.z,c.samples0.w,c.samples1.x);
  for(var k=0u;k<5u;k++){outputs[gid.x].actual[k]=vec4f(globalReliefRadialAltitude(c.ro.xyz+c.rd.xyz*times[k]),times[k],0.0,1.0);}
}`;
}
export function checkRadialGpuBounds(fixture,actual,historical){
  assert.equal(actual.length,fixture.rows.length*96);assert.equal(historical.length,fixture.rows.length*80);
  let bounded=0,unknown=0,enclosed=0,negative=0,positive=0,changed=0;
  fixture.rows.forEach((c,i)=>{
    const at=i*96,lo=actual.readFloatLE(at),hi=actual.readFloatLE(at+4),valid=lo<=hi;
    assert.ok(Number.isFinite(lo)&&Number.isFinite(hi));assert.equal(actual.readFloatLE(at+8),0);assert.equal(actual.readFloatLE(at+12),1);
    if(valid)bounded++;else{unknown++;assert.deepEqual([lo,hi],[1,-1]);}
    for(let k=0;k<5;k++){
      const pos=at+16+k*16,h=actual.readFloatLE(pos),old=historical.readFloatLE((i*5+k)*16);
      assert.equal(actual.readFloatLE(pos+4),c.samples[k]);assert.equal(actual.readFloatLE(pos+8),0);assert.equal(actual.readFloatLE(pos+12),1);
      if(c.cohort!=='invalid'){
        assert.ok(Number.isFinite(h)&&Number.isFinite(old));if(!actual.subarray(pos,pos+16).equals(historical.subarray((i*5+k)*16,(i*5+k+1)*16)))changed++;
      }
      if(valid){assert.ok(Number.isFinite(h)&&lo<=h&&h<=hi,`altitude${i}/${k}: ${h} outside [${lo},${hi}]`);enclosed++;if(h<0)negative++;if(h>0)positive++;}
    }
    if(c.cohort==='invalid')assert.equal(valid,false);else assert.equal(valid,true);
  });
  assert.ok(bounded>0&&unknown>0&&negative>0&&positive>0);
  return{contexts:fixture.rows.length,bounded,unknown,enclosed,negative,positive,changedFiniteScalarRecords:changed};
}

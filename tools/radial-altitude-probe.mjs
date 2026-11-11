import assert from 'node:assert/strict';
import vm from 'node:vm';
import {boundRadialAltitude} from '../engine/world/radial-altitude-envelope.mjs';

const spans=[[.01,100],[.01,1000],[1000,2000],[100000,101000],[5000,6000],[10000,11000],
  [200000,201000],[274000,275000],[.01,275000]];
export function radialAltitudeFixture(uniforms,records){
  assert.equal(uniforms.length,496);assert.equal(records.length%128,0);
  const contexts=[];
  const toy=Buffer.from(uniforms),invalid=Buffer.from(uniforms);
  function set(buffer,at,values){values.forEach((v,i)=>buffer.writeFloatLE(v,at+i*4));}
  set(toy,16,[0,0,0]);set(toy,224,[0,0,-6371000,0]);set(toy,356,[6371000]);
  toy.copy(invalid);set(invalid,224,[0,0,0,0]);
  const cohorts={real:uniforms,toy,invalid};
  function add(cohort,origin,direction,t0,t1,name){
    const u=cohorts[cohort],vec=at=>[0,4,8].map(k=>u.readFloatLE(at+k));
    const args={cameraPosition:vec(16),bodyCenter:vec(224),bodyRadius:u.readFloatLE(356),cameraHeight:u.readFloatLE(236),origin,direction,t0,t1};
    contexts.push({cohort,name,...args,bound:boundRadialAltitude(args)});
  }
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)
    for(const[t0,t1]of spans)add('real',[0,4,8].map(k=>records.readFloatLE(i+k)),[16,20,24].map(k=>records.readFloatLE(i+k)),t0,t1,`ray${i/128}`);
  assert.equal(contexts.length,2457);
  add('toy',[0,0,10],[0,0,1],0,100,'radial');
  add('toy',[0,0,-100],[0,0,0],0,1,'below-datum');
  add('toy',[0,0,0],[1,0,0],30000,31000,'tangent');
  add('toy',[0,0,0],[0,0,1],100000,101000,'far-radial');
  add('invalid',[100,100,100],[0,0,1],0,1,'zero-normal');
  const cases=contexts.flatMap((v,context)=>[0,.13,.5,.81,1].map(a=>({context,t:Math.fround(v.t0+(v.t1-v.t0)*a)})));
  const input=new Float32Array(cases.length*12);
  cases.forEach((v,i)=>{const c=contexts[v.context];input.set([...c.origin,0,...c.direction,0,v.t,0,0,0],i*12);});
  return {contexts,cases,input:Buffer.from(input.buffer),cohorts};
}

export function radialAltitudeShader(canonical,selectorSource){
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  return canonical.match(/struct FrameUniforms \{[\s\S]*?\n\};/)[0]+'\n'+
    ['uCamPos','uBodyCenter','uCameraHeight','uGravityBodyRadius','globalReliefRadialAltitude'].map(n=>selector.functionRange(canonical,n).text).join('\n')+`
@group(0) @binding(0) var<uniform> u: FrameUniforms;
struct Case { ro:vec4f,rd:vec4f,sampleTime:vec4f, }
@group(0) @binding(1) var<storage,read> cases:array<Case>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  outputs[gid.x]=vec4f(globalReliefRadialAltitude(c.ro.xyz+c.rd.xyz*c.sampleTime.x),c.sampleTime.x,0.0,1.0);
}`;
}

export function checkRadialAltitude(fixture,actual){
  assert.equal(actual.length,fixture.cases.length*16);const counts={bounded:0,unknown:0,negative:0,positive:0};
  fixture.cases.forEach((v,i)=>{
    const c=fixture.contexts[v.context],b=c.bound,h=actual.readFloatLE(i*16);
    assert.equal(actual.readFloatLE(i*16+4),v.t);assert.equal(actual.readFloatLE(i*16+8),0);assert.equal(actual.readFloatLE(i*16+12),1);
    if(b.status==='unknown'){counts.unknown++;return;}
    assert.ok(Number.isFinite(h));assert.ok(b.altitude.min<=h&&h<=b.altitude.max,`altitude ${i}: ${h} outside ${JSON.stringify(b)}`);counts.bounded++;
    if(h<0)counts.negative++;if(h>0)counts.positive++;
  });
  const at=name=>fixture.contexts.findIndex(c=>c.name===name)*5;
  for(let i=0;i<5;i++){
    assert.ok(Math.abs(actual.readFloatLE((at('radial')+i)*16)-(10+fixture.cases[at('radial')+i].t))<.01);
    assert.ok(Math.abs(actual.readFloatLE((at('below-datum')+i)*16)+100)<.01);
    const t=fixture.cases[at('tangent')+i].t,expected=t*t/(Math.sqrt(6371000**2+t*t)+6371000);
    assert.ok(Math.abs(actual.readFloatLE((at('tangent')+i)*16)-expected)<.1);
    assert.ok(Math.abs(actual.readFloatLE((at('far-radial')+i)*16)-fixture.cases[at('far-radial')+i].t)<1);
  }
  assert.equal(fixture.contexts.at(-1).bound.status,'unknown');assert.ok(counts.bounded>0&&counts.unknown>0&&counts.negative>0&&counts.positive>0);
  return counts;
}

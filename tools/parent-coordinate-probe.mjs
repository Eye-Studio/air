import assert from 'node:assert/strict';
import vm from 'node:vm';
import {boundParentRayCoordinates} from '../engine/world/parent-ray-coordinate-envelope.mjs';

const spans=[[.01,100],[.01,1000],[1000,2000],[100000,101000],[5000,6000],[10000,11000],
  [200000,201000],[274000,275000],[.01,275000]];
export function parentCoordinateFixture(uniforms,records,field){
  assert.equal(uniforms.length,496);assert.equal(records.length%128,0);
  const header=Buffer.from(field.subarray(0,64)),width=header.readFloatLE(8),height=header.readFloatLE(12);
  const toy=Buffer.from(uniforms),r=6371000,axis=Math.fround(r/Math.sqrt(3));
  [0,0,0].forEach((v,i)=>toy.writeFloatLE(v,16+i*4));
  [-axis,-axis,-axis,0].forEach((v,i)=>toy.writeFloatLE(v,224+i*4));toy.writeFloatLE(r,356);
  const cohorts={real:uniforms,toy},contexts=[];
  function add(cohort,origin,direction,t0,t1,name){
    const u=cohorts[cohort],vec=at=>[0,4,8].map(k=>u.readFloatLE(at+k));
    const args={cameraPosition:vec(16),bodyCenter:vec(224),bodyRadius:u.readFloatLE(356),cameraHeight:u.readFloatLE(236),origin,direction,t0,t1,width,height};
    contexts.push({cohort,name,...args,bound:boundParentRayCoordinates(args)});
  }
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)
    for(const[t0,t1]of spans)add('real',[0,4,8].map(k=>records.readFloatLE(i+k)),[16,20,24].map(k=>records.readFloatLE(i+k)),t0,t1,`ray${i/128}`);
  assert.equal(contexts.length,2457);
  add('toy',[100,200,300],[1,.5,-.25],0,1000,'northeast');
  add('toy',[-10000000,0,0],[0,0,0],0,1,'northwest');
  add('toy',[0,-10000000,0],[0,0,0],0,1,'southeast');
  add('toy',[-axis+100,-axis+10000000,-axis+500],[0,0,0],0,1,'near-pole');
  add('toy',[0,0,-10000000],[0,0,0],0,1,'negative-z');
  const cases=contexts.flatMap((v,context)=>[0,.13,.5,.81,1].map(a=>({context,t:Math.fround(v.t0+(v.t1-v.t0)*a)})));
  const input=new Float32Array(cases.length*12);
  cases.forEach((v,i)=>{const c=contexts[v.context];input.set([...c.origin,0,...c.direction,0,v.t,0,0,0],i*12);});
  return {contexts,cases,input:Buffer.from(input.buffer),cohorts,header};
}

export function parentCoordinateShader(canonical,selectorSource){
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const coarse=selector.functionRange(canonical,'globalReliefCoarseHeight').text;
  const prefix=coarse.slice(0,coarse.indexOf('  if (rawY < 0.0)')).replace('globalReliefCoarseHeight','qaParentCoordinate').replace('-> f32','-> vec2f');
  assert.ok(prefix.includes('let fy = y - f32(iy);'));
  return canonical.match(/struct FrameUniforms \{[\s\S]*?\n\};/)[0]+'\n'+
    ['uCamPos','uBodyCenter','uCameraHeight','uGravityBodyRadius','globalReliefDirection','globalReliefLatLon'].map(n=>selector.functionRange(canonical,n).text).join('\n')+'\n'+prefix+'  return vec2f(x, rawY);\n}\n'+`
@group(0) @binding(0) var<uniform> u: FrameUniforms;
struct Case { ro:vec4f,rd:vec4f,sampleTime:vec4f, }
@group(0) @binding(1) var<storage,read> cases:array<Case>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  let ll=globalReliefLatLon(globalReliefDirection(c.ro.xyz+c.rd.xyz*c.sampleTime.x));
  outputs[gid.x]=vec4f(ll,qaParentCoordinate(ll.x,ll.y));
}`;
}

export function checkParentCoordinate(fixture,actual){
  assert.equal(actual.length,fixture.cases.length*16);const counts={bounded:0,unknown:0};
  fixture.cases.forEach((v,i)=>{
    const c=fixture.contexts[v.context],b=c.bound,values=[0,4,8,12].map(k=>actual.readFloatLE(i*16+k));
    assert.ok(values.every(Number.isFinite));if(b.status==='unknown'){counts.unknown++;return;}
    for(const[k,key]of ['latitude','longitude','x','rawY'].entries())assert.ok(b[key].min<=values[k]&&values[k]<=b[key].max,`${key} ${i}`);
    const y=Math.max(0,Math.min(c.height-1,values[3]));assert.ok(b.y.min<=y&&y<=b.y.max);
    assert.ok(b.texels.x0<=Math.floor(values[2])&&b.texels.x1>=Math.floor(values[2])+2&&b.texels.y0<=Math.floor(y)&&b.texels.y1>=Math.floor(y)+2);counts.bounded++;
  });
  const ll=name=>{const i=fixture.contexts.findIndex(c=>c.name===name)*5;assert.ok(i>=0);return[actual.readFloatLE(i*16),actual.readFloatLE(i*16+4)];};
  assert.ok(ll('northeast').every(v=>v>0));assert.ok(ll('northwest')[0]>0&&ll('northwest')[1]<0);
  assert.ok(ll('southeast')[0]<0&&ll('southeast')[1]>0);
  for(const name of ['near-pole','negative-z'])assert.equal(fixture.contexts.find(c=>c.name===name).bound.status,'unknown');
  assert.ok(counts.bounded>0&&counts.unknown>0);return counts;
}

import assert from 'node:assert/strict';
import vm from 'node:vm';
import {boundPointRayCoordinates} from '../engine/world/point-ray-coordinate-envelope.mjs';
import {boundPointActorMask} from '../engine/world/point-actor-mask-envelope.mjs';

export const maskSpans=Object.freeze([[.01,100],[.01,1000],[1000,2000],[100000,101000],[5000,6000],[10000,11000]]);
const alphas=[0,.13,.5,.81,1];
export function pointActorMaskFixture(field,records){
  const data=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  const descriptor=data[15],frame=data.slice(descriptor+4,descriptor+36),moatCells=data[descriptor+38];
  const contexts=[];
  function add(cohort,f,moat,origin,direction,t0,t1,name){
    const bound=boundPointRayCoordinates({frame:f,origin,direction,t0,t1});
    contexts.push({cohort,name,frame:[...f],moatCells:moat,origin,direction,t0,t1,bound,
      maskBound:boundPointActorMask({coordinates:bound,width:f[7],height:f[11],moatCells:moat})});
  }
  assert.equal(records.length%128,0);
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)
    for(const[t0,t1]of maskSpans)add('real',frame,moatCells,[0,4,8].map(k=>records.readFloatLE(i+k)),[16,20,24].map(k=>records.readFloatLE(i+k)),t0,t1,`ray${i/128}`);
  assert.equal(contexts.length,1638);
  const toy=new Float32Array([0,0,6371000,6371000,1,0,0,513,0,1,0,513,0,0,1,32,256,256,10000,-10000,0,1,0,100,0,0,0,0,1,3855,0,0]);
  const toyField=new Float32Array(64);toyField[15]=16;toyField.set(toy,20);toyField[54]=32;
  const origin=(x,y)=>[Math.fround(6371000*Math.tan((x-256)/10000)),Math.fround(6371000*Math.tan((256-y)/10000)),6371000];
  for(const[name,x,y]of [['inside',128,128],['edge-transition',-16,128],['corner-transition',-16,-16],['far',-128,-128]])
    add('toy',toy,32,origin(x,y),[0,0,0],0,1,name);
  add('toy',toy,32,origin(0,128),[-1000,0,0],0,1,'crossing');
  add('toy',toy,32,[0,200,6371002],[0,0,0],0,1,'coordinate-unknown');
  const cases=contexts.flatMap((v,context)=>alphas.map(a=>({context,t:Math.fround(v.t0+(v.t1-v.t0)*a)})));
  const input=new Float32Array(cases.length*12);
  cases.forEach((v,i)=>{const c=contexts[v.context];input.set([...c.origin,0,...c.direction,0,v.t,0,0,0],i*12);});
  return {contexts,cases,input:Buffer.from(input.buffer),toyField:Buffer.from(toyField.buffer)};
}

export function pointActorMaskShader(canonical,selectorSource){
  const window={};vm.runInNewContext(selectorSource,{window});
  const selector=window.EngineWgslModuleSelector;
  const functions=['pointHeightCoordinate','globalReliefPointVector','globalReliefPointFrameAt','globalReliefPointFrame','globalReliefPointActorMask'];
  return canonical.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)[0]+'\n'+functions.map(n=>selector.functionRange(canonical,n).text).join('\n')+`
struct Case { ro:vec4f,rd:vec4f,sampleTime:vec4f, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  let position=c.ro.xyz+c.rd.xyz*c.sampleTime.x;
  outputs[gid.x]=vec4f(pointHeightCoordinate(globalReliefPointFrame(),position),globalReliefPointActorMask(position),1.0);
}`;
}

export function checkPointActorMask(fixture,actual){
  assert.equal(actual.length,fixture.cases.length*16);
  const counts={bounded:0,unknown:0,zero:0,one:0,transition:0,inadmissible:0};
  fixture.cases.forEach((v,i)=>{
    const c=fixture.contexts[v.context],b=c.maskBound,xy=c.bound;
    const[x,y,mask,marker]=[0,4,8,12].map(k=>actual.readFloatLE(i*16+k));
    assert.ok([x,y,mask].every(Number.isFinite));assert.equal(marker,1);
    if(xy.status==='bounded')assert.ok(xy.x.min<=x&&x<=xy.x.max&&xy.y.min<=y&&y<=xy.y.max);
    if(b.status==='unknown'){counts.unknown++;return;}
    counts.bounded++;assert.ok(b.mask.min<=mask&&mask<=b.mask.max,`mask ${i}`);
    if(!b.compositionAdmissible)counts.inadmissible++;
    if(b.mask.min===0&&b.mask.max===0){assert.equal(mask,0);counts.zero++;}
    else if(b.mask.min===1&&b.mask.max===1){assert.equal(mask,1);counts.one++;}else counts.transition++;
  });
  for(const name of ['inside','far','edge-transition','corner-transition']){
    const at=fixture.contexts.findIndex(c=>c.name===name);assert.ok(at>=0);
    for(let k=0;k<5;k++){const m=actual.readFloatLE((at*5+k)*16+8);
      if(name==='inside')assert.equal(m,0);else if(name==='far')assert.equal(m,1);else assert.ok(m>0&&m<1,name);}
  }
  assert.equal(fixture.contexts.find(c=>c.name==='coordinate-unknown').maskBound.status,'unknown');
  assert.ok(counts.zero>0&&counts.one>0&&counts.transition>0&&counts.unknown>0);
  return counts;
}

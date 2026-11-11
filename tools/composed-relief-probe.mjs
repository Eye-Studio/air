import assert from 'node:assert/strict';
import vm from 'node:vm';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';

const spans=[[.01,100],[.01,1000],[1000,2000],[100000,101000],[5000,6000],[10000,11000],
  [200000,201000],[274000,275000],[.01,275000]];
export function composedReliefFixture(uniforms,records,field){
  assert.equal(uniforms.length,496);assert.equal(records.length%128,0);
  const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  const model=buildComposedReliefEnvelope(packet),vec=at=>[0,4,8].map(k=>uniforms.readFloatLE(at+k));
  const shared={cameraPosition:vec(16),bodyCenter:vec(224),bodyRadius:uniforms.readFloatLE(356),cameraHeight:uniforms.readFloatLE(236)};
  const contexts=[];
  function add(origin,direction,t0,t1,name){const args={...shared,origin,direction,t0,t1};contexts.push({name,...args,bound:model.querySegment(args)});}
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)
    for(const[t0,t1]of spans)add([0,4,8].map(k=>records.readFloatLE(i+k)),[16,20,24].map(k=>records.readFloatLE(i+k)),t0,t1,`ray${i/128}`);
  assert.equal(contexts.length,2457);
  const first=contexts[0],radial=shared.cameraPosition.map((v,i)=>v-shared.bodyCenter[i]),length=Math.hypot(...radial),up=radial.map(v=>v/length);
  for(const[name,delta]of [['inside-control',-10000],['outside-control',20000]])
    add(first.origin.map((v,i)=>Math.fround(v+up[i]*delta)),[0,0,0],0,1,name);
  // Search deterministic geographic samples of the REAL packet. These are
  // controls, not captured Sun rays, and no height/weight bytes are modified.
  const actor=packet[15],camera=packet[actor+37],wanted=new Set(['actor-blend','camera-correction']);
  const mid=b=>(b.min+b.max)/2,targets=[8,16,24,48,128,192,208,212,216,220,224,320,384,464,488,496,504];
  for(const descriptor of [actor,camera]){
    const f=packet.slice(descriptor+4,descriptor+36),phi=Math.atan2(f[20],f[21]);
    for(const gx of targets)for(const gy of targets){
      if(!wanted.size)break;
      const lat=phi+(gy-f[17])/f[19],lon=(gx-f[16])/f[18];
      const local=[Math.cos(lat)*Math.sin(lon),Math.cos(phi)*Math.sin(lat)-Math.sin(phi)*Math.cos(lat)*Math.cos(lon),
        Math.sin(phi)*Math.sin(lat)+Math.cos(phi)*Math.cos(lat)*Math.cos(lon)-1];
      const origin=[0,1,2].map(i=>Math.fround(f[i]+f[3]*(f[4+i]*local[0]+f[8+i]*local[1]+f[12+i]*local[2])));
      const args={...shared,origin,direction:[0,0,0],t0:0,t1:1},b=model.querySegment(args);
      if(b.status!=='bounded')continue;
      const active={
        'actor-blend':b.actor.weight.min>.05&&b.actor.weight.max<.95&&Math.abs(mid(b.actor.height)-mid(b.parent))>.05,
        'camera-correction':b.camera.weight.min>.05&&b.mask.min>.05&&Math.abs(mid(b.camera.height)-mid(b.parent))>.05,
      };
      for(const name of [...wanted])if(active[name]){contexts.push({name,...args,bound:b});wanted.delete(name);}
    }
  }
  assert.equal(wanted.size,0,'Real packet must supply active controls: '+[...wanted].join(','));
  const cases=contexts.flatMap((v,context)=>[0,.13,.5,.81,1].map(a=>({context,t:Math.fround(v.t0+(v.t1-v.t0)*a)})));
  const input=new Float32Array(cases.length*12);
  cases.forEach((v,i)=>{const c=contexts[v.context];input.set([...c.origin,0,...c.direction,0,v.t,0,0,0],i*12);});
  return {contexts,cases,input:Buffer.from(input.buffer)};
}

export function composedReliefShader(canonical,selectorSource,count){
  const window={};vm.runInNewContext(selectorSource,{window});
  const source=canonical+`
struct QaCase { ro:vec4f,rd:vec4f,sampleTime:vec4f, }
struct QaOutput { fieldParentAltitudeMask:vec4f,pointValues:vec4f, }
@group(1) @binding(0) var<storage,read> qaCases:array<QaCase>;
@group(1) @binding(1) var<storage,read_write> qaOutput:array<QaOutput>;
@compute @workgroup_size(64) fn qaComposedMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}let c=qaCases[gid.x];let pos=c.ro.xyz+c.rd.xyz*c.sampleTime.x;
  let ll=globalReliefLatLon(globalReliefDirection(pos));
  let camera=u32(globalRelief[u32(globalRelief[15])+37u]);
  qaOutput[gid.x]=QaOutput(vec4f(globalReliefField(pos),globalReliefSampleHeight(ll.x,ll.y),globalReliefRadialAltitude(pos),globalReliefPointActorMask(pos)),
    vec4f(globalReliefPointSample(pos),globalReliefPointSampleAt(camera,pos)));
}`;
  return window.EngineWgslModuleSelector.selectStageModuleSource(source,'qaComposedMain');
}

export function checkComposedRelief(fixture,actual){
  assert.equal(actual.length,fixture.cases.length*32);const counts={bounded:0,unknown:0,negative:0,positive:0};
  fixture.cases.forEach((v,i)=>{
    const b=fixture.contexts[v.context].bound,values=Array.from({length:8},(_,k)=>actual.readFloatLE(i*32+k*4));
    assert.ok(values.every(Number.isFinite));if(b.status==='unknown'){counts.unknown++;return;}
    const bounds=[b.field,b.parent,b.altitude,b.mask,b.actor.height,b.actor.weight,b.camera.height,b.camera.weight];
    bounds.forEach((r,k)=>assert.ok(r.min<=values[k]&&values[k]<=r.max,`component${k} case${i}: ${values[k]} outside ${JSON.stringify(r)}`));
    counts.bounded++;if(values[0]<0)counts.negative++;if(values[0]>0)counts.positive++;
  });
  for(const[name,sign]of [['inside-control',-1],['outside-control',1]]){
    const index=fixture.contexts.findIndex(c=>c.name===name);assert.equal(fixture.contexts[index].bound.status,'bounded',name);
    for(let i=0;i<5;i++)assert.ok(sign*actual.readFloatLE((index*5+i)*32)>1000,name);
  }
  for(const name of ['actor-blend','camera-correction']){
    const index=fixture.contexts.findIndex(c=>c.name===name);assert.ok(index>=0);assert.equal(fixture.contexts[index].bound.status,'bounded');
    for(let k=0;k<5;k++){
      const at=(index*5+k)*32,parent=actual.readFloatLE(at+4),mask=actual.readFloatLE(at+12);
      const a=actual.readFloatLE(at+20),w=actual.readFloatLE(at+28);
      if(name==='actor-blend'){assert.ok(a>.05&&a<.95);assert.ok(Math.abs(actual.readFloatLE(at+16)-parent)*a>.001);}
      else{assert.ok(w*mask>.0025);assert.ok(Math.abs(actual.readFloatLE(at+24)-parent)*w*mask>.001);}
    }
  }
  assert.ok(counts.bounded>0&&counts.unknown>0&&counts.negative>0&&counts.positive>0);return counts;
}

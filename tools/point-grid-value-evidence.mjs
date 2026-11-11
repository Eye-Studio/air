import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundPointRayCoordinates} from '../engine/world/point-ray-coordinate-envelope.mjs';
import {boundPointGridValues} from '../engine/world/point-grid-value-envelope.mjs';

export function verifyPointGridValues(read,{field,records,selectorSource,canonicalSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.equal(r.valueMode,true);assert.equal(r.adapter.vendor,'nvidia');assert.equal(r.resourcesDestroyed,4);assert.deepEqual(r.errors,[]);
  assert.equal(createHash('sha256').update(field).digest('hex'),r.fieldSha256);assert.equal(r.fieldBinding.bindingBytes,20635844);assert.equal(r.fieldBinding.packetBytes,field.length);
  const data=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),d=data[15],c=data[d+37],grids=new Map();
  for(const at of [d,c]){const off=data[at+2],w=data[at+4+7],h=data[at+4+11];grids.set(off,buildHeightEnvelope({data:data.subarray(off,off+w*h),width:w,height:h}));}
  const contexts=json('probe/contexts.json'),cases=json('probe/cases.json'),input=read('probe/input.bin'),actual=read('probe/actual.bin');
  assert.equal(contexts.length,3280);assert.equal(cases.length,16400);assert.equal(input.length,16400*176);assert.equal(actual.length,16400*16);
  // Bounds and input packing alone prove self-consistency, not fixture identity.
  const frames=[data.slice(d+4,d+36),data.slice(c+4,c+36)],offsets=[data[d+2],data[c+2]];
  let next=0;
  function context(frame,origin,direction,t0,t1,name,offset){
    const v=contexts[next++];assert.equal(v.name,name);assert.deepEqual(v.frame,[...frame]);
    assert.deepEqual(v.origin,origin);assert.deepEqual(v.direction,direction);
    assert.deepEqual([v.t0,v.t1,v.dataOffset],[t0,t1,offset]);
  }
  assert.equal(records.length%128,0);
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259){
    for(let f=0;f<2;f++)for(const[t0,t1]of [[.01,100],[.01,1000],[1000,2000],[100000,101000],[5000,6000],[10000,11000]])
      context(frames[f],[0,4,8].map(k=>records.readFloatLE(i+k)),[16,20,24].map(k=>records.readFloatLE(i+k)),t0,t1,`ray${i/128}-frame${f}`,offsets[f]);
  }
  assert.equal(next,3276);
  const toy=new Float32Array([0,0,6371000,6371000,1,0,0,513,0,1,0,513,0,0,1,32,256,256,10000,-10000,0,1,0,100,0,0,0,0,1,3855,0,0]);
  context(toy,[0,200,6371002],[0,0,0],0,1,'zero-angle-unknown',offsets[0]);
  context(toy,[100,200,-6371000],[0,0,0],0,1,'behind-unknown',offsets[0]);
  context(toy,[Math.fround(6371000*Math.tan(-.024)),Math.fround(6371000*Math.tan(.024)),6371000],[0,0,0],0,1,'transition-control',offsets[0]);
  context(toy,[Math.fround(6371000*Math.tan(-.0256)),100000,6371000],[1000,0,0],0,1,'support-crossing-control',offsets[0]);
  assert.equal(next,contexts.length);
  for(const v of contexts){assert.deepEqual(v.bound,boundPointRayCoordinates({...v,frame:new Float32Array(v.frame)}));assert.ok(grids.has(v.dataOffset));
    assert.deepEqual(v.valueBound,boundPointGridValues({grid:grids.get(v.dataOffset),coordinates:v.bound,blendCells:v.frame[15]}));}
  const counts={bounded:0,unknown:0,plateau:0,outside:0,transition:0,compositionInadmissible:0,realUnknownOutsideZero:0};
  for(let i=0;i<cases.length;i++){
    const sample=cases[i];assert.equal(sample.context,Math.floor(i/5));const v=contexts[sample.context],b=v.bound,value=v.valueBound;
    assert.equal(sample.t,Math.fround(v.t0+(v.t1-v.t0)*[0,.13,.5,.81,1][i%5]));
    const words=[...v.frame,...v.origin,0,...v.direction,0,sample.t,v.dataOffset,0,0];
    for(let k=0;k<44;k++)assert.equal(input.readFloatLE(i*176+k*4),words[k]);
    const[x,y,h,w]=[0,4,8,12].map(k=>actual.readFloatLE(i*16+k));assert.ok([x,y,h,w].every(Number.isFinite));
    if(b.status==='bounded')assert.ok(b.x.min<=x&&x<=b.x.max&&b.y.min<=y&&y<=b.y.max);
    if(value.status==='unknown'){
      counts.unknown++;if(v.name.startsWith('ray')&&(x<0||y<0||x>v.frame[7]-1||y>v.frame[11]-1)){assert.equal(h,0);assert.equal(w,0);counts.realUnknownOutsideZero++;}continue;
    }
    counts.bounded++;assert.ok(value.height.min<=h&&h<=value.height.max&&value.weight.min<=w&&w<=value.weight.max);
    if(!value.compositionAdmissible)counts.compositionInadmissible++;
    if(value.weight.min===1&&value.weight.max===1){counts.plateau++;assert.equal(w,1);}
    else if(value.weight.min===0&&value.weight.max===0){counts.outside++;assert.equal(h,0);assert.equal(w,0);}else counts.transition++;
  }
  assert.equal(counts.bounded,15020);assert.equal(counts.unknown,1380);assert.equal(r.boundedSamples,counts.bounded);assert.equal(r.unknownSamples,counts.unknown);
  const transition=contexts.findIndex(v=>v.name==='transition-control'),crossing=contexts.findIndex(v=>v.name==='support-crossing-control');
  assert.equal(contexts[transition].valueBound.status,'bounded');assert.equal(contexts[crossing].valueBound.status,'unknown');
  for(let k=0;k<5;k++){const w=actual.readFloatLE((transition*5+k)*16+12);assert.ok(w>0&&w<1);}
  assert.ok(counts.realUnknownOutsideZero>0);assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector,shader=read('probe/shader.wgsl').toString();
  for(const name of ['pointHeightCoordinate','pointHeightSample'])assert.equal(selector.functionRange(shader,name).text,selector.functionRange(canonicalSource,name).text);
  const struct=canonicalSource.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)[0];
  const expected=`${struct}\n${selector.functionRange(canonicalSource,'pointHeightCoordinate').text}\n${selector.functionRange(canonicalSource,'pointHeightSample').text}
struct Case { frame:PointHeightFrame,ro:vec4f,rd:vec4f,sampleTime:vec4f, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${cases.length}u){return;}let c=cases[gid.x];
  let coordinate=pointHeightCoordinate(c.frame,c.ro.xyz+c.rd.xyz*c.sampleTime.x);
  outputs[gid.x]=vec4f(coordinate,pointHeightSample(u32(c.sampleTime.y),c.frame,coordinate));
}`;
  assert.equal(shader,expected);
  return {...counts,scope:r.scope};
}

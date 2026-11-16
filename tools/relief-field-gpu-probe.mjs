import assert from 'node:assert/strict';
import vm from 'node:vm';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';
import {sub as intervalSubtract} from '../engine/world/f32-coordinate-interval.mjs';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';
import {buildHeightEnvelopeGpuPacket} from '../engine/world/height-envelope-gpu-packet.mjs';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';
import {pointGridBoundsWgsl} from '../shaders/webgpu/point-grid-bounds.mjs';
import {pointMaskBoundsWgsl} from '../shaders/webgpu/point-mask-bounds.mjs';
import {parentCoordinateBoundsWgsl} from '../shaders/webgpu/parent-coordinate-bounds.mjs';
import {parentGridBoundsWgsl} from '../shaders/webgpu/parent-grid-bounds.mjs';
import {radialAltitudeBoundsWgsl} from '../shaders/webgpu/radial-altitude-bounds.mjs';
import {heightPolynomialBoundsWgsl} from '../shaders/webgpu/height-polynomial-bounds.mjs';
import {reliefFieldBoundsWgsl} from '../shaders/webgpu/relief-field-bounds.mjs';
import {heightEnvelopeQueryWgsl} from '../shaders/webgpu/height-envelope-query.mjs';
import {heightEnvelopeCoverWgsl} from '../shaders/webgpu/height-envelope-cover.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {elideOpaquePairParent} from '../shaders/webgpu/point-pair-parent-elision.mjs';
export function reliefFieldGpuFixture(field,original){
  assert.ok(Array.isArray(original)&&Number.isInteger(original.length)&&original.length>=1&&original.length<=2461,'Fixture count must be 1..2461');const f=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  const world=buildPlanetHeightEnvelopes(f);assert.equal(world.version,4);assert.ok(f[9]>0);
  const actor=f[15],camera=f[actor+37],specs=[[16,f[2],f[3],true],[f[9],602,602,false],[f[actor+2],f[actor+11],f[actor+15],false],[f[camera+2],f[camera+11],f[camera+15],false]];
  const packets=[],bases=[];let words=0;
  for(const[offset,width,height,periodicX]of specs){bases.push(words);const p=buildHeightEnvelopeGpuPacket({data:f.subarray(offset,offset+width*height),width,height,periodicX});packets.push(p);words+=p.length;}
  const packed=new Uint32Array(words);let at=0;for(const p of packets){packed.set(p,at);at+=p.length;}
  const rows=original.map(c=>({...c,time:interval(c.t0,c.t1),samples:[0,.13,.5,.81,1].map(a=>Math.fround(c.t0+(c.t1-c.t0)*a))}));
  const data=new Float32Array(rows.length*24),u32=new Uint32Array(data.buffer);
  rows.forEach((c,i)=>{data.set([...c.origin,0,...c.direction,0,c.time.min,c.time.max,0,0],i*24);u32.set(bases,i*24+12);data.set([...c.samples,0,0,0],i*24+16);});
  return{rows,input:Buffer.from(data.buffer),packet:Buffer.from(packed.buffer),bases};
}
export function reliefFieldGpuLibrary(canonical,selector,{envelopeCover=false}={}){
  if(typeof envelopeCover!=='boolean')throw TypeError('Envelope-cover policy must be boolean');
  const window={};vm.runInNewContext(selector,{window});const api=window.EngineWgslModuleSelector;
  const candidate=buildPointZeroAngleSource(elideOpaquePairParent(canonical,api.functionRange),api.functionRange);
  const replaceOnce=(text,anchor,replacement)=>{
    assert.equal(text.split(anchor).length,2,'Unique envelope backend anchor required');return text.replace(anchor,replacement);
  };
  const query=envelopeCover?heightEnvelopeCoverWgsl:heightEnvelopeQueryWgsl;
  const hierarchy=replaceOnce(query,'@group(0) @binding(0)','@group(1) @binding(0)');
  const coverRange=text=>envelopeCover?replaceOnce(text,'heightEnvelopeRect(base,rect,budget).xy','heightEnvelopeCover(base,rect).xy'):text;
  return candidate+'\n'+[f32IntervalCoreWgsl,pointCoordinateBoundsWgsl,coverRange(pointGridBoundsWgsl),pointMaskBoundsWgsl,parentCoordinateBoundsWgsl,coverRange(parentGridBoundsWgsl),radialAltitudeBoundsWgsl,heightPolynomialBoundsWgsl,hierarchy,reliefFieldBoundsWgsl].join('\n');
}
export function reliefFieldGpuShader(canonical,selector,{boundsOnly=false,envelopeCover=false}={}){
  if(typeof boundsOnly!=='boolean')throw TypeError('Bounds-only policy must be boolean');
  if(typeof envelopeCover!=='boolean')throw TypeError('Envelope-cover policy must be boolean');
  const window={};vm.runInNewContext(selector,{window});const api=window.EngineWgslModuleSelector;
  let source=reliefFieldGpuLibrary(canonical,selector,{envelopeCover})+`
struct Case { ro:vec4f,rd:vec4f,time:vec4f,bases:vec4u,samples0:vec4f,samples1:vec4f, }
struct Sample { fieldParentAltitudeMask:vec4f,pointValues:vec4f, }
struct Output { bound:AirReliefFieldBounds,actual:array<Sample,5>, }
@group(1) @binding(1) var<storage,read> cases:array<Case>;
@group(1) @binding(2) var<storage,read_write> outputs:array<Output>;
@compute @workgroup_size(64) fn qaReliefFieldMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  outputs[gid.x].bound=airReliefFieldBounds(c.ro.xyz,c.rd.xyz,c.time.xy,c.bases,512u);
  let times=array<f32,5>(c.samples0.x,c.samples0.y,c.samples0.z,c.samples0.w,c.samples1.x);
  for(var k=0u;k<5u;k++){
    let pos=c.ro.xyz+c.rd.xyz*times[k];let ll=globalReliefLatLon(globalReliefDirection(pos));let camera=u32(globalRelief[u32(globalRelief[15])+37u]);
    outputs[gid.x].actual[k]=Sample(vec4f(globalReliefField(pos),globalReliefSampleHeight(ll.x,ll.y),globalReliefRadialAltitude(pos),globalReliefPointActorMask(pos)),vec4f(globalReliefPointSample(pos),globalReliefPointSampleAt(camera,pos)));
  }
}`;
  if(boundsOnly){
    source=source.replace('struct Output { bound:AirReliefFieldBounds,actual:array<Sample,5>, }','struct Output { bound:AirReliefFieldBounds, }');
    const range=api.functionRange(source,'qaReliefFieldMain');assert.ok(range);
    const entry=`fn qaReliefFieldMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  outputs[gid.x].bound=airReliefFieldBounds(c.ro.xyz,c.rd.xyz,c.time.xy,c.bases,512u);
}`;
    source=source.slice(0,range.start)+entry+source.slice(range.end);
  }
  return api.selectStageModuleSource(source,'qaReliefFieldMain');
}
export function checkReliefFieldGpu(fixture,actual,historical){
  assert.equal(actual.length,fixture.rows.length*240);assert.equal(historical.length,fixture.rows.length*160);
  let opaque=0,polynomial=0,unknown=0,enclosedFields=0,enclosedComponents=0,changedScalarRecords=0,positive=0,negative=0;
  fixture.rows.forEach((c,i)=>{
    const at=i*240,b=Array.from({length:8},(_,j)=>[actual.readFloatLE(at+j*8),actual.readFloatLE(at+j*8+4)]),policy=actual.readUInt32LE(at+64);
    assert.ok([0,1,2].includes(policy));assert.deepEqual([68,72,76].map(k=>actual.readUInt32LE(at+k)),[0,0,0]);
    b.forEach(v=>assert.ok(v.every(Number.isFinite)));
    const keys=policy===1?[0,2,3,4,5]:policy===2?[0,1,2,3,4,5,6,7]:[];
    for(let j=0;j<8;j++)if(keys.includes(j))assert.ok(b[j][0]<=b[j][1]);else assert.deepEqual(b[j],[1,-1]);
    if(policy===0)unknown++;else if(policy===1){opaque++;assert.deepEqual(b[3],[0,0]);assert.deepEqual(b[5],[1,1]);}else polynomial++;
    for(let k=0;k<5;k++){
      const pos=at+80+k*32,values=Array.from({length:8},(_,j)=>actual.readFloatLE(pos+j*4));assert.ok(values.every(Number.isFinite));
      if(!actual.subarray(pos,pos+32).equals(historical.subarray((i*5+k)*32,(i*5+k+1)*32)))changedScalarRecords++;
      for(const j of keys){assert.ok(b[j][0]<=values[j]&&values[j]<=b[j][1],`fieldcomponent${j}/${i}/${k}: ${values[j]} outside${b[j]}`);enclosedComponents++;}
      if(policy){enclosedFields++;if(values[0]>0)positive++;if(values[0]<0)negative++;}
      if(c.name==='inside-control'){assert.ok(policy>0);assert.ok(values[0]<-1000);}
      if(c.name==='outside-control'){assert.ok(policy>0);assert.ok(values[0]>1000);}
      if(c.name==='actor-blend'){
        assert.equal(policy,2);assert.ok(values[5]>.05&&values[5]<.95);assert.ok(Math.abs(values[4]-values[1])*values[5]>.001);
        assert.equal(values[3],0); // With actor muted, the zero mask leaves altitude-parent.
      }
      if(c.name==='camera-correction'){
        assert.equal(policy,2);assert.ok(values[7]*values[3]>.0025);assert.ok(Math.abs(values[6]-values[1])*values[7]*values[3]>.001);
        assert.equal(values[5],0); // With camera muted, zero actor weight leaves altitude-parent.
      }
      if(c.name==='actor-blend'||c.name==='camera-correction'){
        const muted=intervalSubtract(interval(values[2],values[2]),interval(values[1],values[1]));
        assert.ok(values[0]<muted.min||values[0]>muted.max,'Final field must distinguish muted active term');
      }
    }
  });
  assert.ok(opaque>0&&polynomial>0&&unknown>0&&positive>0&&negative>0);
  return{contexts:fixture.rows.length,opaque,polynomial,unknown,enclosedFields,enclosedComponents,changedScalarRecords,positive,negative,packetBytes:fixture.packet.length};
}

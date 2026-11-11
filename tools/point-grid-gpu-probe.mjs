import assert from 'node:assert/strict';
import vm from 'node:vm';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';
import {buildHeightEnvelopeGpuPacket} from '../engine/world/height-envelope-gpu-packet.mjs';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';
import {pointGridBoundsWgsl} from '../shaders/webgpu/point-grid-bounds.mjs';
import {heightEnvelopeQueryWgsl} from '../shaders/webgpu/height-envelope-query.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';

export function pointGridGpuFixture(field,original){
  assert.equal(original.length,3280);const f=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),actor=f[15],camera=f[actor+37];
  const packets=[],bases=new Map();let words=0;
  for(const d of [actor,camera]){
    const offset=f[d+2],width=f[d+11],height=f[d+15],p=buildHeightEnvelopeGpuPacket({data:f.subarray(offset,offset+width*height),width,height});
    bases.set(offset,words);packets.push(p);words+=p.length;
  }
  const packet=new Uint32Array(words);let next=0;for(const p of packets){packet.set(p,next);next+=p.length;}
  const rows=original.map(c=>({...c,time:interval(c.t0,c.t1),samples:[0,.13,.5,.81,1].map(a=>Math.fround(c.t0+(c.t1-c.t0)*a)),base:bases.get(c.dataOffset)}));
  const data=new Float32Array(rows.length*52),u32=new Uint32Array(data.buffer);
  rows.forEach((c,i)=>{assert.ok(Number.isInteger(c.base));data.set([...c.frame,...c.origin,0,...c.direction,0,...c.samples.slice(0,4),c.samples[4],c.time.min,c.time.max,0],i*52);u32.set([c.base,c.dataOffset,512,0],i*52+48);});
  return{packet:Buffer.from(packet.buffer),input:Buffer.from(data.buffer),rows};
}
export function pointGridGpuShader(canonical,selector,count){
  const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange,s=buildPointZeroAngleSource(canonical,range);
  const structure=s.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)[0];
  return [structure,range(s,'pointHeightAngleFinite').text,range(s,'pointHeightCoordinate').text,range(s,'pointHeightSample').text,
    f32IntervalCoreWgsl,pointCoordinateBoundsWgsl,heightEnvelopeQueryWgsl,pointGridBoundsWgsl].join('\n')+`
struct Case { frame:PointHeightFrame,ro:vec4f,rd:vec4f,times0:vec4f,times1:vec4f,params:vec4u, }
struct Output { bound:vec4f,coordinate:vec4f,actual:array<vec4f,5>, }
@group(0) @binding(1) var<storage,read> cases:array<Case>;
@group(0) @binding(2) var<storage,read_write> outputs:array<Output>;
@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}let c=cases[gid.x];
  let coordinate=airPointCoordinateBounds(c.frame,c.ro.xyz,c.rd.xyz,c.times1.yz);
  let b=airPointGridBounds(c.params.x,coordinate.x,coordinate.y,c.frame.up.w,c.params.z);
  outputs[gid.x].bound=vec4f(b.height,b.weight);outputs[gid.x].coordinate=vec4f(coordinate.x,coordinate.y);
  let times=array<f32,5>(c.times0.x,c.times0.y,c.times0.z,c.times0.w,c.times1.x);
  for(var k=0u;k<5u;k++){
    let xy=pointHeightCoordinate(c.frame,c.ro.xyz+c.rd.xyz*times[k]);
    outputs[gid.x].actual[k]=vec4f(xy,pointHeightSample(c.params.y,c.frame,xy));
  }
}`;
}
export function checkPointGridGpu(fixture,actual,historical){
  assert.equal(actual.length,fixture.rows.length*112);assert.equal(historical.length,fixture.rows.length*80);
  let bounded=0,unknown=0,enclosed=0,transition=0,outside=0,crossing=0;
  fixture.rows.forEach((c,i)=>{
    const at=i*112,[lo,hi,wlo,whi]=[0,4,8,12].map(k=>actual.readFloatLE(at+k)),valid=lo<=hi&&wlo<=whi;
    assert.ok([lo,hi,wlo,whi].every(Number.isFinite));if(valid)bounded++;else{unknown++;assert.deepEqual([lo,hi,wlo,whi],[1,-1,1,-1]);}
    for(let k=0;k<5;k++){
      const offset=at+32+k*16,values=[0,4,8,12].map(j=>actual.readFloatLE(offset+j));assert.ok(values.every(Number.isFinite));
      assert.ok(actual.subarray(offset,offset+16).equals(historical.subarray((i*5+k)*16,(i*5+k+1)*16)),`Original sample${i}/${k} changed`);
      const[x,y,h,w]=values;if(valid){assert.ok(lo<=h&&h<=hi&&wlo<=w&&w<=whi,`Point height/weight enclosure ${i}/${k}`);enclosed++;}
      if(c.name==='transition-control'){assert.equal(valid,true);assert.ok(w>0&&w<1);transition++;}
      if(c.name==='support-crossing-control'){assert.equal(valid,true);crossing++;}
      if(c.name.startsWith('ray')&&(x<0||y<0||x>c.frame[7]-1||y>c.frame[11]-1)){assert.equal(h,0);assert.equal(w,0);outside++;}
    }
    if(c.name==='behind-unknown')assert.equal(valid,false);
  });
  assert.ok(bounded>0&&unknown>0&&outside>0);assert.equal(transition,5);assert.equal(crossing,5);
  return{contexts:fixture.rows.length,bounded,unknown,enclosed,transition,outside,crossing,packetBytes:fixture.packet.length};
}

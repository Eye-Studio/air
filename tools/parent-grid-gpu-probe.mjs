import assert from 'node:assert/strict';
import vm from 'node:vm';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';
import {buildHeightEnvelopeGpuPacket} from '../engine/world/height-envelope-gpu-packet.mjs';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';
import {parentCoordinateBoundsWgsl} from '../shaders/webgpu/parent-coordinate-bounds.mjs';
import {pointGridBoundsWgsl} from '../shaders/webgpu/point-grid-bounds.mjs';
import {parentGridBoundsWgsl} from '../shaders/webgpu/parent-grid-bounds.mjs';
import {heightEnvelopeQueryWgsl} from '../shaders/webgpu/height-envelope-query.mjs';

export function parentGridGpuFixture(field,original){
  assert.equal(original.length,2462);const f=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  const parent=buildHeightEnvelopeGpuPacket({data:f.subarray(16,16+f[2]*f[3]),width:f[2],height:f[3],periodicX:true});
  assert.ok(f[9]>0);const fine=buildHeightEnvelopeGpuPacket({data:f.subarray(f[9],f[9]+602*602),width:602,height:602});
  const packet=new Uint32Array(parent.length+fine.length);packet.set(parent);packet.set(fine,parent.length);
  const rows=original.map(c=>({...c,time:interval(c.t0,c.t1),samples:[0,.13,.5,.81,1].map(a=>Math.fround(c.t0+(c.t1-c.t0)*a))}));
  const data=new Float32Array(rows.length*24),u32=new Uint32Array(data.buffer);
  rows.forEach((c,i)=>{data.set([...c.origin,0,...c.direction,0,c.time.min,c.time.max,0,0],i*24);u32.set([0,parent.length,1,512],i*24+12);data.set([...c.samples,0,0,0],i*24+16);});
  return{rows,input:Buffer.from(data.buffer),packet:Buffer.from(packet.buffer)};
}
export function parentGridGpuShader(canonical,selector){
  const window={};vm.runInNewContext(selector,{window});const api=window.EngineWgslModuleSelector;
  const coarse=api.functionRange(canonical,'globalReliefCoarseHeight').text;
  const prefix=coarse.slice(0,coarse.indexOf('  if (rawY < 0.0)')).replace('globalReliefCoarseHeight','qaParentCoordinate').replace('-> f32','-> vec2f');
  assert.ok(prefix.includes('let fy = y - f32(iy);'));
  const hierarchy=heightEnvelopeQueryWgsl.replace('@group(0) @binding(0)','@group(1) @binding(0)');assert.notEqual(hierarchy,heightEnvelopeQueryWgsl);
  const source=canonical+'\n'+f32IntervalCoreWgsl+pointCoordinateBoundsWgsl+parentCoordinateBoundsWgsl+hierarchy+pointGridBoundsWgsl+parentGridBoundsWgsl+'\n'+prefix+'  return vec2f(x,rawY);\n}\n'+`
struct Case { ro:vec4f,rd:vec4f,time:vec4f,params:vec4u,samples0:vec4f,samples1:vec4f, }
struct Output { angles:vec4f,coordinates:vec4f,height:vec4f,actual:array<vec4f,5>,samples:array<vec4f,5>, }
@group(1) @binding(1) var<storage,read> cases:array<Case>;
@group(1) @binding(2) var<storage,read_write> outputs:array<Output>;
@compute @workgroup_size(64) fn qaParentGridMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  let b=airParentCoordinateBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),c.ro.xyz,c.rd.xyz,c.time.xy,u32(globalRelief[2]),u32(globalRelief[3]));
  let height=airParentGridHeightBounds(b,c.params.x,c.params.y,c.params.z!=0u,vec2u(u32(globalRelief[11]),u32(globalRelief[12])),c.params.w);
  outputs[gid.x].angles=vec4f(b.latitude,b.longitude);outputs[gid.x].coordinates=vec4f(b.x,b.rawY);outputs[gid.x].height=vec4f(height,0.0,1.0);
  let times=array<f32,5>(c.samples0.x,c.samples0.y,c.samples0.z,c.samples0.w,c.samples1.x);
  for(var k=0u;k<5u;k++){
    let ll=globalReliefLatLon(globalReliefDirection(c.ro.xyz+c.rd.xyz*times[k]));
    outputs[gid.x].actual[k]=vec4f(ll,qaParentCoordinate(ll.x,ll.y));
    outputs[gid.x].samples[k]=vec4f(globalReliefSampleHeight(ll.x,ll.y),times[k],0.0,1.0);
  }
}`;
  return api.selectStageModuleSource(source,'qaParentGridMain');
}
export function checkParentGridGpu(fixture,actual,historical){
  assert.equal(actual.length,fixture.rows.length*208);assert.equal(historical.length,fixture.rows.length*80);
  let boundedCoordinates=0,unknownCoordinates=0,boundedHeights=0,unknownHeights=0,enclosedCoordinates=0,enclosedHeights=0,changedScalarCoordinates=0;
  fixture.rows.forEach((c,i)=>{
    const at=i*208,b=Array.from({length:10},(_,k)=>actual.readFloatLE(at+k*4));assert.ok(b.every(Number.isFinite));
    const cv=[0,2,4,6].every(k=>b[k]<=b[k+1]),hv=b[8]<=b[9];
    if(cv)boundedCoordinates++;else{unknownCoordinates++;assert.deepEqual(b.slice(0,8),[1,-1,1,-1,1,-1,1,-1]);}
    if(hv)boundedHeights++;else{unknownHeights++;assert.deepEqual(b.slice(8,10),[1,-1]);}
    assert.equal(actual.readFloatLE(at+40),0);assert.equal(actual.readFloatLE(at+44),1);
    for(let k=0;k<5;k++){
      const xy=at+48+k*16,values=Array.from({length:4},(_,j)=>actual.readFloatLE(xy+j*4));assert.ok(values.every(Number.isFinite));
      if(!actual.subarray(xy,xy+16).equals(historical.subarray((i*5+k)*16,(i*5+k+1)*16)))changedScalarCoordinates++;
      if(cv){values.forEach((v,j)=>assert.ok(b[j*2]<=v&&v<=b[j*2+1],`parentcoord${i}/${k}/${j}`));enclosedCoordinates++;}
      const pos=at+128+k*16,height=actual.readFloatLE(pos);assert.ok(Number.isFinite(height));
      assert.equal(actual.readFloatLE(pos+4),c.samples[k]);assert.equal(actual.readFloatLE(pos+8),0);assert.equal(actual.readFloatLE(pos+12),1);
      if(hv){assert.ok(b[8]<=height&&height<=b[9],`parentheight${i}/${k}: ${height} outside[${b[8]},${b[9]}]`);enclosedHeights++;}
    }
    if(['near-pole','negative-z'].includes(c.name)){assert.equal(cv,false);assert.equal(hv,false);}
    if(['northeast','northwest','southeast'].includes(c.name))assert.equal(cv,true);
  });
  assert.ok(boundedCoordinates>0&&unknownCoordinates>0&&boundedHeights>0&&unknownHeights>0);
  return{contexts:fixture.rows.length,boundedCoordinates,unknownCoordinates,boundedHeights,unknownHeights,enclosedCoordinates,enclosedHeights,changedScalarCoordinates,packetBytes:fixture.packet.length};
}

import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { createFocusedSunShadowFrame } from '../engine/render/focused-sun-shadow-frame.mjs';
import { createCascadedSunShadowLookupWGSL, focusedSunShadowWeight } from '../shaders/webgpu/cascaded-sun-shadow.mjs';
import { STATIC_SUN_SHADOW_DEPTH_WGSL } from '../shaders/webgpu/static-sun-shadow.mjs';
import { createStaticSunShadowPass } from '../rhi/static-sun-shadow-pass.mjs';
import { packRigidVertices } from '../rhi/rigid-surface-pass.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

// Coordinator invocation (fresh output directory, installed offline Dawn):
// node tools/focused-sun-shadow-gpu.mjs <absolute-dawn.node> <absolute-output> [d3d12|vulkan|metal]
// Default CLI is the <=160s parent watchdog; --child is its internal entry.
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const sha = b => createHash('sha256').update(b).digest('hex');
const unit = a => a.map(v=>v/Math.hypot(...a));
export const WATCHDOG_MS = 160000;
export const MEASUREMENT_REPETITIONS = 64;

/** TEST-only command recording: repeat COMPLETE passes, including attachment
 * clears, not just draws rejected by an already-populated depth attachment.
 * Same owner matrices/buffers remain reserved until the single submission.
 * Timestamp each stage from its first pass begin to its last pass end. */
export function createRepeatedPassEncoder(raw,{querySet=null,repetitions=MEASUREMENT_REPETITIONS}={}) {
  assert.ok(Number.isSafeInteger(repetitions)&&repetitions>=1&&repetitions<=256);
  const counts={renderStages:0,computeStages:0,renderPasses:0,computePasses:0};
  const record=(kind,descriptor)=>{
    const index=kind==='beginRenderPass'?counts.renderStages++*2:4+counts.computeStages++*2;
    const commands=[];let ended=false;
    return new Proxy({}, {get(_target,key){
      if(key==='end')return ()=>{
        assert.equal(ended,false);ended=true;
        for(let repeat=0;repeat<repetitions;repeat++){
          const timestampWrites=querySet?{querySet,
            ...(repeat===0?{beginningOfPassWriteIndex:index}:{}),
            ...(repeat===repetitions-1?{endOfPassWriteIndex:index+1}:{})}:null;
          const pass=raw[kind]({...descriptor,...(timestampWrites&&Object.keys(timestampWrites).length>1?{timestampWrites}:{})});
          for(const [method,args]of commands)pass[method](...args);
          pass.end();counts[kind==='beginRenderPass'?'renderPasses':'computePasses']++;
        }
      };
      return (...args)=>{assert.equal(ended,false);commands.push([key,args]);};
    }});
  };
  const encoder=new Proxy(raw,{get(target,key){
    if(key==='beginRenderPass'||key==='beginComputePass')return descriptor=>record(key,descriptor??{});
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  return {encoder,counts};
}

export function aggregateTimestamps(bytes,repetitions) {
  assert.equal(bytes.byteLength,48);assert.ok(Number.isSafeInteger(repetitions)&&repetitions>0);
  const raw=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const t=Array.from({length:6},(_,i)=>raw.readBigUInt64LE(i*8));
  for(let i=1;i<6;i++)assert.ok(t[i]>=t[i-1],'Ordered real producer/consumer timestamps');
  const aggregateMs={far:Number(t[1]-t[0])/1e6,near:Number(t[3]-t[2])/1e6,receiver:Number(t[5]-t[4])/1e6,
    producerInclusive:Number(t[5]-t[0])/1e6};
  assert.ok(Object.values(aggregateMs).every(v=>v>0),'Repeated workload still below timestamp resolution; no performance acceptance');
  return {...Object.fromEntries(Object.entries(aggregateMs).map(([key,v])=>[key,v/repetitions])),aggregateMs,repetitions};
}

// All bindings are harness-owned. The production helper remains unchanged.
export const RECEIVER_WGSL = createCascadedSunShadowLookupWGSL() + `
struct Frame { farMatrix:mat4x4f, nearMatrix:mat4x4f, params:vec4f, }
struct Sample { visibility:vec4f, lighting:vec4f, }
@group(0) @binding(0) var farMap:texture_depth_2d;
@group(0) @binding(1) var nearMap:texture_depth_2d;
@group(0) @binding(2) var<uniform> frame:Frame;
@group(0) @binding(3) var<storage,read> positions:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> samples:array<Sample>;
@compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&positions)){return;}
 let p=positions[id.x].xyz;let sun=frame.params.x>0.5;let near=frame.params.y>0.5;
 let visibility=cascadedSunShadowVisibility(farMap,nearMap,frame.farMatrix,frame.nearMatrix,
  p,vec2f(0.002),sun,near,frame.params.z,frame.params.w);
 let farValue=staticSunShadowVisibility(farMap,frame.farMatrix,p,0.002);
 let nearValue=staticSunShadowVisibility(nearMap,frame.nearMatrix,p,0.002);
 let clip=frame.nearMatrix*vec4f(p,1.0);
 let weight=focusedSunShadowWeight(clip.xyz/clip.w,textureDimensions(nearMap),frame.params.z,frame.params.w);
 let direct=select(0.0,2.0,sun)*visibility;
 samples[id.x].visibility=vec4f(visibility,farValue,nearValue,weight);
 samples[id.x].lighting=vec4f(0.23,0.4,direct,0.23+0.4+direct);
}
`;

/** Deliberate TEST-ONLY capability shim; no production texture usage changes. */
export function createDepthReadbackDevice(device, copySrc = globalThis.GPUTextureUsage?.COPY_SRC) {
  assert.ok(Number.isInteger(copySrc)&&copySrc>0);
  const textures=[];
  const wrapped=new Proxy(device,{get(target,key){
    if(key==='createTexture')return descriptor=>{
      const capture=descriptor.label==='static-sun-shadow-depth'&&descriptor.format==='depth32float';
      const texture=target.createTexture(capture?{...descriptor,usage:descriptor.usage|copySrc}:descriptor);
      if(capture)textures.push(texture);return texture;
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  return {device:wrapped,textures};
}

function mesh(positions,indices) {
  const count=positions.length/3;
  return {positions:new Float32Array(positions),indices:new Uint32Array(indices),
    normals:new Float32Array(Array.from({length:count},()=>[0,1,0]).flat()),uvs:new Float32Array(count*2)};
}

/** Real indexed fixture triangles, not collision proxies or analytic GPU boxes. */
export function createFixture() {
  const sun=unit([.3,1,.2]),along=[.8,0,.6],across=[-.6,0,.8];
  const center=[.073,8,.117],half=[6,.02,.02],boxAxes=[along,[0,1,0],across];
  const vertices=[];
  for(let n=0;n<8;n++)vertices.push(...center.map((v,i)=>v+boxAxes.reduce((s,a,k)=>s+a[i]*half[k]*((n>>k)&1?1:-1),0)));
  const indices=[0,2,3,0,3,1,4,5,7,4,7,6,0,1,5,0,5,4,2,6,7,2,7,3,0,4,6,0,6,2,1,3,7,1,7,5];
  const blocker=mesh(vertices,indices),ground=mesh([-160,0,-160,160,0,-160,160,0,160,-160,0,160],[0,2,1,0,3,2]);
  const bounds={min:[-160,-1,-160],max:[160,30,160]},axes=[[1,0,0],[0,1,0],[0,0,1]];
  const shadowCenter=center.map((v,i)=>i===1?0:v-center[1]*sun[i]/sun[1]);
  const interest={min:[shadowCenter[0]-8,-.1,shadowCenter[2]-8],max:[shadowCenter[0]+8,.1,shadowCenter[2]+8]};
  const options={bounds,axes,worldSun:sun};
  const far=createStaticSunShadowFrame(options),near=createFocusedSunShadowFrame({...options,receiverBounds:interest});
  const delta=near.lightAxes[0].map(v=>v*near.texelSizeMeters[0]*.2);
  const shifted=createFocusedSunShadowFrame({...options,receiverBounds:{
    min:interest.min.map((v,i)=>v+delta[i]),max:interest.max.map((v,i)=>v+delta[i])}});
  assert.deepEqual(near.matrix,shifted.matrix,'Subtexel camera interest shift must retain exact packed projection');
  const points=[],tags=[];
  // Dense transverse grid resolves a 4 cm feature; its area is not inferred
  // from a few handpicked black pixels. All samples are saved and checked.
  for(let y=0;y<65;y++)for(let x=0;x<257;x++){
    const t=(y/64-.5)*11,u=(x/256-.5)*1.024;
    points.push(...shadowCenter.map((v,i)=>v+along[i]*t+across[i]*u),1);tags.push('thin-grid');
  }
  const gridCount=tags.length;
  for(const edge of [-4,0,.5,1,2,5,8,9,12])for(const side of [-1,1]){
    points.push(...groundAtClip(near.matrix,[side*(1-edge/512),0]),1);tags.push('blend-edge-'+edge);
  }
  for(const q of [[0,1.1],[0,-1.1],[1.1,0],[-1.1,0]]){
    points.push(...groundAtClip(near.matrix,q),1);tags.push('outside');
  }
  return {sun,box:{center,axes:boxAxes,half},blocker,ground,bounds,interest,far,near,shifted,
    shadowCenter,positions:new Float32Array(points),tags,gridCount,delta};
}

export function project(matrix,p) {
  return [0,1,2].map(r=>matrix[r]*p[0]+matrix[4+r]*p[1]+matrix[8+r]*p[2]+matrix[12+r]);
}
export function groundAtClip(m,xy) {
  const a=xy[0]-m[12],b=xy[1]-m[13],det=m[0]*m[9]-m[8]*m[1];
  assert.ok(Math.abs(det)>1e-12);
  return [(a*m[9]-m[8]*b)/det,0,(m[0]*b-a*m[1])/det];
}

export function triangleRay(mesh,origin,direction) {
  let closest=Infinity;
  for(let i=0;i<mesh.indices.length;i+=3){
    const [a,b,c]=Array.from(mesh.indices.subarray(i,i+3),j=>Array.from(mesh.positions.subarray(j*3,j*3+3)));
    const e1=sub(b,a),e2=sub(c,a),h=cross(direction,e2),det=dot(e1,h);
    if(Math.abs(det)<1e-12)continue;
    const s=sub(origin,a),u=dot(s,h)/det;if(u<0||u>1)continue;
    const q=cross(s,e1),v=dot(direction,q)/det;if(v<0||u+v>1)continue;
    const t=dot(e2,q)/det;if(t>1e-6)closest=Math.min(closest,t);
  }
  return closest;
}

// Independent slab oracle uses the authored oriented box, not mesh triangles.
export function boxRay(box,origin,direction) {
  const relative=sub(origin,box.center);let enter=-Infinity,exit=Infinity;
  for(let i=0;i<3;i++){
    const p=dot(relative,box.axes[i]),d=dot(direction,box.axes[i]);
    if(Math.abs(d)<1e-12){if(Math.abs(p)>box.half[i])return Infinity;continue;}
    const a=(-box.half[i]-p)/d,b=(box.half[i]-p)/d;
    enter=Math.max(enter,Math.min(a,b));exit=Math.min(exit,Math.max(a,b));
  }
  return exit>=Math.max(enter,1e-6)?Math.max(enter,1e-6):Infinity;
}

/** Bilinear footprint oracle uses only triangle rays at light texel centers,
 * NOT GPU depth or the GPU helper. Band is conservative ground-plane reach of
 * the two-tap support plus a half-texel raster-cell uncertainty. */
export function footprintOracle(fixture,frame,resolution,position) {
  const q=project(frame.matrix,position);
  if(Math.abs(q[0])>1||Math.abs(q[1])>1||q[2]<0||q[2]>1)return {visibility:1,uncertain:false,bandMeters:0};
  const pixel=[(q[0]*.5+.5)*resolution-.5,(-q[1]*.5+.5)*resolution-.5];
  const base=pixel.map(Math.floor),blend=pixel.map((v,i)=>v-base[i]);
  let visibility=0,reach=0;
  const rayStates=[];
  for(let y=0;y<2;y++)for(let x=0;x<2;x++){
    const tx=base[0]+x,ty=base[1]+y,w=(x?blend[0]:1-blend[0])*(y?blend[1]:1-blend[1]);
    let lit=1;
    if(tx>=0&&ty>=0&&tx<resolution&&ty<resolution){
      const p=groundAtClip(frame.matrix,[(tx+.5)*2/resolution-1,1-(ty+.5)*2/resolution]);
      lit=Number(!Number.isFinite(triangleRay(fixture.blocker,p,fixture.sun)));
      reach=Math.max(reach,Math.hypot(...sub(p,position)));rayStates.push(lit);
    }
    visibility+=lit*w;
  }
  const cell0=groundAtClip(frame.matrix,[q[0]+1/resolution,q[1]+1/resolution]);
  const cell1=groundAtClip(frame.matrix,[q[0]+1/resolution,q[1]-1/resolution]);
  const cell=Math.max(Math.hypot(...sub(cell0,position)),Math.hypot(...sub(cell1,position)));
  const bandMeters=reach+cell;
  // Probe both sides of the blocker width normal across the entire uncertainty
  // band. No uncertain point is silently counted as a confident binary witness.
  const normal=fixture.box.axes[2];
  const states=[-1,0,1].map(s=>Number(!Number.isFinite(boxRay(fixture.box,
    position.map((v,i)=>v+s*bandMeters*normal[i]),fixture.sun))));
  return {visibility,uncertain:new Set([...states,...rayStates]).size>1,bandMeters};
}

export function createOracles(fixture) {
  const count=fixture.tags.length,records=new Float32Array(count*8);
  for(let i=0;i<count;i++){
    const p=Array.from(fixture.positions.subarray(i*4,i*4+3));
    const triangle=triangleRay(fixture.blocker,p,fixture.sun),box=boxRay(fixture.box,p,fixture.sun);
    assert.equal(Number.isFinite(triangle),Number.isFinite(box),'Independent triangle/box ray disagreement');
    const far=footprintOracle(fixture,fixture.far,2048,p),near=footprintOracle(fixture,fixture.near,1024,p);
    records.set([Number(!Number.isFinite(triangle)),far.visibility,near.visibility,
      Number(far.uncertain),Number(near.uncertain),far.bandMeters,near.bandMeters,
      focusedSunShadowWeight(project(fixture.near.matrix,p),[1024,1024],1,8)],i*8);
  }
  return records;
}

export function validateSamples(fixture,oracle,captures) {
  const count=fixture.tags.length,stats={binaryBlocked:0,nearCoreDarkness:0,farCoreDarkness:0,
    nearBinaryL1:0,farBinaryL1:0,nearFilteredMaxError:0,farFilteredMaxError:0,uncertainNear:0,uncertainFar:0,
    confidentNear:0,confidentFar:0,blendWitnesses:0,outsideWitnesses:0};
  const base=captures['near+far'];
  for(const [name,values] of Object.entries(captures)){
    assert.equal(values.length,count*8,name);
    for(let i=0;i<count;i++){
      const at=i*8,v=Array.from(values.subarray(at,at+8));
      assert.ok(v.every(Number.isFinite),name+' poisoned/nonfinite output');
      assert.ok(v.slice(0,4).every(x=>x>=-2e-6&&x<=1+2e-6));
      assert.ok(Math.abs(v[4]-.23)<1e-6&&Math.abs(v[5]-.4)<1e-6,'Ambient/headlamp invariant');
      assert.ok(Math.abs(v[6]-(name==='Sun-off'?0:2*v[0]))<1e-6);
      assert.ok(Math.abs(v[7]-(.23+.4+v[6]))<1e-6);
      if(name==='Sun-off')assert.equal(v[0],1);
      if(name==='occluder-omission')assert.ok(Math.abs(v[0]-1)<2e-6,'Ground-only must not self-shadow');
      if(name==='faronly'||name==='near-disabled')assert.equal(v[0],v[1]);
      if(name!=='occluder-omission'){
        assert.equal(v[1],base[at+1],'Far depth/lookup invariant across flags and interest shift');
        assert.equal(v[2],base[at+2],'Near depth/lookup invariant across flags and subtexel shift');
      }
      if(name==='subtexel'||name.startsWith('warm-'))assert.deepEqual(values.subarray(at,at+8),base.subarray(at,at+8));
    }
  }
  assert.deepEqual(captures.faronly,captures['near-disabled']);
  for(let i=0;i<count;i++){
    const at=i*8,o=oracle.subarray(at,at+8),v=base.subarray(at,at+8);
    stats.nearFilteredMaxError=Math.max(stats.nearFilteredMaxError,Math.abs(v[2]-o[2]));
    stats.farFilteredMaxError=Math.max(stats.farFilteredMaxError,Math.abs(v[1]-o[1]));
    assert.ok(Math.abs(v[3]-o[7])<.0005,'Smooth footprint-safe weight must match CPU');
    assert.ok(Math.abs(v[0]-(v[1]*(1-v[3])+v[2]*v[3]))<2e-6);
    if(o[7]===0){assert.equal(v[0],v[1]);stats.outsideWitnesses++;}
    if(o[7]>0&&o[7]<1)stats.blendWitnesses++;
    if(i<fixture.gridCount){
      assert.equal(o[7],1);stats.nearBinaryL1+=Math.abs(v[0]-o[0]);stats.farBinaryL1+=Math.abs(v[1]-o[0]);
      stats.uncertainNear+=o[4];stats.uncertainFar+=o[3];
      if(!o[4]){stats.confidentNear++;assert.ok(Math.abs(v[2]-o[0])<.01,'Confident near triangle witness');}
      if(!o[3]){stats.confidentFar++;assert.ok(Math.abs(v[1]-o[0])<.01,'Confident far triangle witness');}
      if(o[0]===0){stats.binaryBlocked++;stats.nearCoreDarkness+=1-v[0];stats.farCoreDarkness+=1-v[1];}
    }
  }
  stats.nearBinaryL1/=fixture.gridCount;stats.farBinaryL1/=fixture.gridCount;
  stats.nearCoreDarkness/=stats.binaryBlocked;stats.farCoreDarkness/=stats.binaryBlocked;
  assert.ok(stats.binaryBlocked>200&&stats.confidentNear>1000&&stats.confidentFar>1000);
  assert.ok(stats.blendWitnesses>=4&&stats.outsideWitnesses>=4);
  assert.ok(stats.nearFilteredMaxError<.02&&stats.farFilteredMaxError<.02,'Actual depth lookup must match independent footprint rays');
  assert.ok(stats.nearCoreDarkness>stats.farCoreDarkness+.15&&stats.nearCoreDarkness>.4,'Near must recover resolvable thin-shadow contrast, not just blur');
  assert.ok(stats.nearBinaryL1<stats.farBinaryL1*.85,'Near must reduce binary triangle-oracle error');
  return stats;
}

export async function run([dawn,output,backend='d3d12']) {
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));assert.ok(['d3d12','vulkan','metal'].includes(backend));
  await mkdir(output);const pins={};
  const save=async(name,value)=>{
    const b=typeof value==='string'?Buffer.from(value):Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
    await writeFile(join(output,name),b,{flag:'wx'});pins[name]={bytes:b.length,sha256:sha(b)};
  };
  const fixture=createFixture(),oracles=createOracles(fixture),packed=[fixture.ground,fixture.blocker].map(packRigidVertices);
  for(const [i,data] of packed.entries())for(const key of ['vertices','indices'])await save(`mesh-${i}-${key}.bin`,data[key]);
  for(const [name,frame] of [['far',fixture.far],['near',fixture.near],['subtexel',fixture.shifted]])await save(name+'-matrix.bin',frame.matrix);
  await save('positions.bin',fixture.positions);await save('oracle-f32x8.bin',oracles);
  await save('receiver-executed.wgsl',RECEIVER_WGSL);await save('depth-executed.wgsl',STATIC_SUN_SHADOW_DEPTH_WGSL);
  await save('fixture.json',JSON.stringify({...fixture,positions:undefined,ground:undefined,blocker:undefined,
    far:undefined,near:undefined,shifted:undefined,oracleColumns:['binaryLit','farFiltered','nearFiltered','farUncertain','nearUncertain','farBandMeters','nearBandMeters','nearWeight'],
    outputColumns:['cascade','far','near','weight','ambient','headlamp','directSun','total'],
    scope:'Controlled actual triangle mesh, NOT production forest content or ordinary rendered image.'},null,2));
  for(const path of ['tools/focused-sun-shadow-gpu.mjs','engine/render/focused-sun-shadow-frame.mjs','engine/render/static-sun-shadow-frame.mjs',
    'rhi/static-sun-shadow-pass.mjs','rhi/rigid-surface-pass.mjs','rhi/gpu-buffer-retirement.mjs',
    'shaders/webgpu/cascaded-sun-shadow.mjs','shaders/webgpu/static-sun-shadow.mjs','tools/dawn-runtime-owner.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  let report;
  try {
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  report=await withDawnRuntime(api.create(['backend='+backend]),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const timestamp=adapter.features.has('timestamp-query');
    const device=await adapter.requestDevice({requiredFeatures:timestamp?['timestamp-query']:[]});
    const shim=createDepthReadbackDevice(device),owned=[],owners=[],pending=new Set(),errors=[],cleanup=[];
    let closing=false,scope=false,encoder,failure,result;
    const onError=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',onError);
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push('Device lost: '+info.message);});
    const deadline=setTimeout(()=>{errors.push('Child device deadline');closing=true;device.destroy();},140000);
    const own=r=>(owned.push(r),r),buffer=(label,size,usage)=>own(device.createBuffer({label,size,usage}));
    const read=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
    try{
      device.pushErrorScope('validation');scope=true;
      const compileStart=performance.now();
      for(const resolution of [2048,1024])owners.push(await createStaticSunShadowPass(shim.device,{resolution}));
      assert.equal(shim.textures.length,2);
      const geometry=packed.map((data,i)=>{
        const vertexBuffer=buffer('mesh-'+i+'-vertices',data.vertices.byteLength,GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST);
        const indexBuffer=buffer('mesh-'+i+'-indices',data.indices.byteLength,GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST);
        device.queue.writeBuffer(vertexBuffer,0,data.vertices);device.queue.writeBuffer(indexBuffer,0,data.indices);
        return {vertexBuffer,indexBuffer,indexCount:data.indices.length};
      });
      const positions=buffer('receivers',fixture.positions.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(positions,0,fixture.positions);
      const outputBuffer=buffer('receiver-output',fixture.tags.length*32,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const frameBuffer=buffer('receiver-frame',144,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      const module=device.createShaderModule({label:'focused-sun-receivers',code:RECEIVER_WGSL});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probe'}});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:shim.textures[0].createView()},{binding:1,resource:shim.textures[1].createView()},
        {binding:2,resource:{buffer:frameBuffer}},{binding:3,resource:{buffer:positions}},{binding:4,resource:{buffer:outputBuffer}}]});
      const compileMs=performance.now()-compileStart;
      const measurementRepetitions=timestamp?MEASUREMENT_REPETITIONS:1;
      const query=timestamp?own(device.createQuerySet({type:'timestamp',count:6})):null;
      const resolve=timestamp?buffer('timestamp-resolve',48,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC):null;
      const captures={},timings=[];
      const cases=[{name:'faronly',near:false},{name:'near+far'},{name:'near-disabled',near:false},{name:'Sun-off',sun:false},
        {name:'occluder-omission',omit:true},{name:'subtexel',shift:true},...Array.from({length:6},(_,i)=>({name:'warm-'+i}))];
      for(const c of cases){
        for(const owner of owners)owner.beginFrame();
        const raw=device.createCommandEncoder();
        const repeated=createRepeatedPassEncoder(raw,{querySet:query,repetitions:measurementRepetitions});encoder=repeated.encoder;
        const nearFrame=c.shift?fixture.shifted:fixture.near;
        const frames=[fixture.far,nearFrame],draws=c.omit?[geometry[0]]:geometry;
        for(let i=0;i<2;i++){pending.add(owners[i]);owners[i].encode(encoder,{geometry:draws,frame:frames[i]});}
        assert.equal(repeated.counts.renderStages,2);
        const packet=new Float32Array(36);packet.set(fixture.far.matrix);packet.set(nearFrame.matrix,16);
        packet.set([Number(c.sun!==false),Number(c.near!==false),nearFrame.pcfBorderTexels,8],32);
        device.queue.writeBuffer(frameBuffer,0,packet);await save(c.name+'-packet.bin',packet);
        device.queue.writeBuffer(outputBuffer,0,new Float32Array(fixture.tags.length*8).fill(NaN));
        const pass=encoder.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(fixture.tags.length/64));pass.end();
        assert.equal(repeated.counts.renderPasses,2*measurementRepetitions);
        assert.equal(repeated.counts.computePasses,measurementRepetitions);
        const capture=buffer(c.name+'-read',outputBuffer.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
        encoder.copyBufferToBuffer(outputBuffer,0,capture,0,outputBuffer.size);
        const depthReads=[];
        for(let i=0;i<2;i++){
          const size=i===0?2048:1024,row=size*4;
          const b=buffer(c.name+'-depth-'+i,row*size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
          encoder.copyTextureToBuffer({texture:shim.textures[i],aspect:'depth-only'},{buffer:b,bytesPerRow:row},[size,size]);depthReads.push(b);
        }
        const timing=query?buffer(c.name+'-timing',48,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ):null;
        if(query){encoder.resolveQuerySet(query,0,6,resolve,0);encoder.copyBufferToBuffer(resolve,0,timing,0,48);}
        device.queue.submit([encoder.finish()]);
        const completions=[];for(const owner of owners){completions.push(owner.afterSubmit(encoder));pending.delete(owner);}
        await Promise.all(completions);
        const bytes=await read(capture);captures[c.name]=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
        await save(c.name+'-receivers.bin',bytes);
        const depthStats=[];
        for(let i=0;i<2;i++){
          const bytes=await read(depthReads[i]),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
          let touched=0,min=1;for(let at=0;at<bytes.length;at+=4){const d=view.getFloat32(at,true);assert.ok(Number.isFinite(d)&&d>=0&&d<=1);if(d<1)touched++;min=Math.min(min,d);}
          assert.ok(touched>1000,'Actual full depth draw required');depthStats.push({touched,min});
          await save(c.name+(i===0?'-far-depth.bin':'-near-depth.bin'),bytes);
        }
        let gpuMs=null;
        if(timing){
          const bytes=await read(timing);await save(c.name+'-timestamps.bin',bytes);
          gpuMs=aggregateTimestamps(bytes,measurementRepetitions);
        }
        timings.push({name:c.name,gpuMs,depthStats,passes:{...repeated.counts}});
        for(const b of [capture,...depthReads,timing].filter(Boolean)){b.destroy();owned.splice(owned.indexOf(b),1);}
      }
      assert.equal(await device.popErrorScope(),null);scope=false;assert.deepEqual(errors,[]);
      const stats=validateSamples(fixture,oracles,captures);
      result={executionPassed:true,backend,adapter:adapter.info.description,compileMs,stats,timings,
        timestampAvailable:timestamp,measurementRepetitions,
        timestampScope:'Stage-grouped complete passes: far x64, near x64, diagnostic receiver x64. Raw aggregateMs and normalized per-triplet gpuMs; NOT interleaved frames/FPS. Excludes copies/readbacks/CPU. Far-only controls still draw BOTH maps. Final repeated outputs all read/validated.',
        samplesPerCase:fixture.tags.length,cases:cases.map(c=>c.name),nearDepthBytes:4*1024*1024,farDepthBytes:4*2048*2048,
        ordinaryAccepted:false,performanceAccepted:false,nativeAccepted:false};
    }catch(e){failure=e;}
    for(const owner of pending)try{owner.discard(encoder);}catch(e){cleanup.push(String(e));}
    try{await device.queue.onSubmittedWorkDone();}catch(e){cleanup.push(String(e));}
    if(scope)try{const e=await device.popErrorScope();if(e)errors.push(String(e.message));}catch(e){cleanup.push(String(e));}
    for(const owner of owners)try{await owner.dispose();}catch(e){cleanup.push(String(e));}
    for(const resource of owned)try{resource.destroy();}catch(e){cleanup.push(String(e));}
    closing=true;device.destroy();await lost;clearTimeout(deadline);device.removeEventListener('uncapturederror',onError);
    await save('errors.json',JSON.stringify({errors,cleanup,failure:failure?String(failure.stack):null},null,2));
    if(failure||cleanup.length||errors.length)throw new AggregateError([...(failure?[failure]:[]),...cleanup.map(x=>Error(x)),...errors.map(x=>Error(x))],'Focused Sun GPU failed');
    return {...result,errors,cleanup};
  });
  } catch(error) {
    await save('failure.json',JSON.stringify({failure:String(error.stack),causes:Array.from(error.errors??[],String)},null,2));
    await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});
    throw error;
  }
  await save('report.json',JSON.stringify(report,null,2));
  await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}

/** Parent watchdog also bounds native compile/shutdown hangs that timers in
 * the Dawn child cannot interrupt. No shell, retry, network or hidden fallback. */
export function runWithWatchdog(args,{spawnProcess=spawn,deadlineMs=WATCHDOG_MS}={}) {
  assert.ok(Number.isInteger(deadlineMs)&&deadlineMs>0&&deadlineMs<=WATCHDOG_MS);
  return new Promise((resolve,reject)=>{
    const child=spawnProcess(process.execPath,[fileURLToPath(import.meta.url),'--child',...args],
      {stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false});
    let stdout='',stderr='',settled=false;
    const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);if(error)reject(error);else resolve(result);};
    const timer=setTimeout(()=>{
      try{child.kill('SIGKILL');}finally{finish(Error('Focused Sun parent watchdog exceeded '+deadlineMs+'ms'));}
    },deadlineMs);
    child.stdout.on('data',b=>{stdout=(stdout+String(b)).slice(-1048576);});
    child.stderr.on('data',b=>{stderr=(stderr+String(b)).slice(-1048576);});
    child.once('error',e=>finish(e));
    child.once('close',(code,signal)=>finish(code===0?null:Error(`Focused Sun child failed code=${code} signal=${signal}\n${stderr}\n${stdout}`),{code,signal,stdout,stderr}));
  });
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const args=process.argv.slice(2);
  (args[0]==='--child'?run(args.slice(1)):runWithWatchdog(args)).then(r=>console.log(JSON.stringify(r)))
    .catch(e=>{console.error(e);process.exitCode=1;});
}

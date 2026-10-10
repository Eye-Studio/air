import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const baselineRevision = 'dc33e7f7b464f90ce56b5712411eff563c9652dd';
const relative = 'shaders/webgpu/ray-character.js';
function chunk(text) {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(text, context);
  return context.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
}
const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
const sub = (a,b) => a.map((x,i)=>x-b[i]);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function triangleDistance(ro,rd,a,b,c) {
  const e1=sub(b,a), e2=sub(c,a), p=cross(rd,e2), det=dot(e1,p);
  if (Math.abs(det)<1e-7) return -1;
  const tvec=sub(ro,a), u=dot(tvec,p)/det;
  if (u<0 || u>1) return -1;
  const q=cross(tvec,e1), v=dot(rd,q)/det;
  if (v<0 || u+v>1) return -1;
  const t=dot(e2,q)/det;
  return t>.001 ? t : -1;
}

export async function buildCharacterAnyHitFixture(root, { missControl=false }={}) {
  root=resolve(root);
  const helpers={window:{}};
  vm.createContext(helpers);
  vm.runInContext(readFileSync(resolve(root,'shaders/webgpu/ray-glass-transport-builder.js'),'utf8'),helpers);
  const functionRange=(source,name)=>helpers.window.EngineGlassTransportBuilder.functionRange(source,name);
  const selectedText=readFileSync(resolve(root,relative),'utf8');
  const original=readFileSync(resolve(root,'tools/fixtures/character-bvh-original-dc33e7f.wgsl'),'utf8').replace(/\r\n/g,'\n');
  const oracleSha256='e31defd04e0f18a302ab0822ed8e0752359390aee50f9a1513909444b4417382';
  if(createHash('sha256').update(original).digest('hex')!==oracleSha256) throw new Error('Pinned original BVH oracle changed');
  const selected=chunk(selectedText);
  const query=functionRange(selected,'characterBvhQuery').text;
  const nearest=functionRange(selected,'characterBvhHit').text;
  const originalQuery=functionRange(original,'characterBvhHit').text;
  const reference=originalQuery.replace('fn characterBvhHit(', 'fn originalBvhHit(');
  const body=text=>text.slice(text.indexOf('{')+1,-1).replace(/\s+/g,'');
  const early='if(hit.x>0.0&&hit.x<best){if(stopOnHit){returnhit.x;}best=hit.x;found=true;}';
  const candidateBody=body(query);
  if(candidateBody.split(early).length!==2 || candidateBody.replace(early,
    'if(hit.x>0.0&&hit.x<best){best=hit.x;found=true;}')!==body(originalQuery)) {
    throw new Error('Traversal changed beyond the single any-hit early return');
  }
  const triangle=functionRange(selected,'intersectTriangle').text;
  if (triangle!==functionRange(original,'intersectTriangle').text) throw new Error('Triangle predicate changed');
  const { createCharacterShadowBvh }=await import(pathToFileURL(resolve(root,'engine/character/shadow-bvh.mjs')));
  // Three depth layers of separated squares, each split at a shared diagonal.
  const positions=[];
  for (const z of [1,2,4]) for (const x of [-2,0,2]) {
    positions.push(x,0,z,x+1,0,z,x,1,z, x+1,0,z,x+1,1,z,x,1,z);
  }
  const xyz=new Float32Array(positions), indices=Uint32Array.from({length:xyz.length/3},(_,i)=>i);
  const packet=createCharacterShadowBvh(xyz,indices);
  packet.refit(xyz,new Float32Array(indices.length*2),new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]));
  const cases=[];
  for (const x of [-3,-2,-1.75,-1,0,.25,1,2,2.25,3])
    for (const y of [0,.25,.5,1,1.5]) for (const max of [.001,1,1.0001,2,8]) {
      cases.push({ro:[x,y,0,max],rd:[0,0,1,0]});
    }
  for (const ro of [[0,.25,1],[0,.25,2],[0,.25,5],[.25,.25,0]])
    for (const rd of [[0,0,-1],[1,0,0],[0,1,0],[1e-21,0,1],[.125,0,1],[0,0,0]])
      cases.push({ro:[...ro,10],rd:[...rd,0]});
  const expected=cases.map(c=>{
    let best=c.ro[3], found=false;
    for (let i=0;i<xyz.length;i+=9) {
      const t=triangleDistance(c.ro.slice(0,3),c.rd.slice(0,3),Array.from(xyz.slice(i,i+3)),Array.from(xyz.slice(i+3,i+6)),Array.from(xyz.slice(i+6,i+9)));
      if (t>0 && t<best) {best=t;found=true;}
    }
    return [Number(found),found?best:-1,Number(found),1];
  });
  const inputs=new Float32Array(cases.length*88);
  cases.forEach((c,i)=>{inputs.set(c.ro,i*88);inputs.set(c.rd,i*88+4);});
  const literals=Array.from(packet.data,x=>`${x===0?'0':x}f`).join(',');
  const call=`characterBvhQuery(c.ro.xyz,c.rd.xyz,c.ro.w,${packet.nodeCount},${packet.triangleOffset},true)>0.0`;
  const shader=`
struct Case {ro:vec4f,rd:vec4f,pad:array<vec4f,20>,}
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
const characterTris:array<f32,${packet.data.length}>=array<f32,${packet.data.length}>(${literals});
${triangle}
${query}
${nearest}
${reference}
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) gid:vec3u) { }
@compute @workgroup_size(64) fn expand(@builtin(global_invocation_id) gid:vec3u) { }
@compute @workgroup_size(64) fn lighting(@builtin(global_invocation_id) gid:vec3u) { }
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&cases)){return;} let c=cases[gid.x];
 let blocked=${missControl?'false':call};
 let distance=characterBvhHit(c.ro.xyz,c.rd.xyz,c.ro.w,${packet.nodeCount},${packet.triangleOffset});
 let old=originalBvhHit(c.ro.xyz,c.rd.xyz,c.ro.w,${packet.nodeCount},${packet.triangleOffset});
 outputs[2u*gid.x+1u]=vec4f(select(0.0,1.0,blocked),distance,select(0.0,1.0,old>0.0),1.0);
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid:vec3u) {
 if(gid.x>=arrayLength(&cases)){return;} let c=cases[gid.x];
 let old=originalBvhHit(c.ro.xyz,c.rd.xyz,c.ro.w,${packet.nodeCount},${packet.triangleOffset});
 outputs[2u*gid.x]=vec4f(select(0.0,1.0,old>0.0),old,select(0.0,1.0,old>0.0),1.0);
}`;
  return {format:'direct-continuation-probe-v2',shader,inputs:Array.from(inputs),input_stride:352,record_stride:816,
    expected,names:cases.map((_,i)=>`ray-${i}`),missControl,baselineRevision,
    sourceSha256:createHash('sha256').update(selectedText).digest('hex'),
    shaderSha256:createHash('sha256').update(shader).digest('hex'),
    scope:'Selected query/nearest helper and pinned original traversal plus CPU brute force, synthetic eighteen-triangle BVH; tolerance-based nearest distance, not full character or FPS.'};
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const [root,output,...flags]=process.argv.slice(2);
  if(!root||!output||flags.some(f=>f!=='--miss-control')||flags.length>1) throw new Error('Usage: character-anyhit-fixture.mjs <source-root> <fresh.json> [--miss-control]');
  const fixture=await buildCharacterAnyHitFixture(root,{missControl:flags.length===1});
  writeFileSync(resolve(output),JSON.stringify(fixture),{flag:'wx'});
  console.log(JSON.stringify({cases:fixture.expected.length,shaderSha256:fixture.shaderSha256,missControl:fixture.missControl}));
}

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {loadRocketEvidence} from '../../tests/helpers/rocket-evidence-cas.mjs';
import {buildAdaptiveReliefQueryFixture} from './adaptive-relief-query-fixture.mjs';
import {createPackedReliefSurface} from '../../engine/world/packed-relief-surface.mjs';

/** All adaptive triangle offset holdouts, using actual uploaded F32 triangles. */
export async function buildAdaptiveReliefFieldFixture(){
  const mesh=buildAdaptiveReliefQueryFixture(),root=n=>new URL('../../docs/evidence/'+n+'/',import.meta.url);
  const c=loadRocketEvidence(root('composed-relief-controls-20261111'),[]),p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
  const read=n=>c.blob(c.archive.cases.composed.files['probe/'+n]);
  const field=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']),uniforms=read('uniforms.bin');assert.equal(uniforms.length,496);
  const frame=JSON.parse(read('contexts.json'))[0],surface=createPackedReliefSurface(new Float32Array(Uint8Array.from(field).buffer));
  const count=mesh.packet.triCount*9,points=new Float32Array(count*4),anchor=mesh.metadata.frame.anchor,up=mesh.metadata.frame.axes[1];
  let row=0;
  for(let tri=0;tri<mesh.packet.triCount;tri++)for(const w of [[.2,.2,.6],[.2,.6,.2],[.6,.2,.2]])for(const offset of [-.1,0,.1]){
    const base=mesh.packet.triangleOffset+tri*16;
    const position=anchor.map((v,k)=>Math.fround(v+w.reduce((sum,weight,j)=>sum+weight*mesh.packet.data[base+j*3+k],0)+offset*up[k]));
    points.set([...position,Math.fround(surface.samplePosition(position,frame).field)],row*4);row++;
  }
  const window={};vm.runInNewContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const source=window.EngineWgslModuleSelector.selectStageModuleSource(read('shader.wgsl').toString()+`
@group(1) @binding(30) var<storage,read> qaAdaptiveFieldPoints:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> qaAdaptiveFieldResults:array<vec4f>;
@compute @workgroup_size(64) fn qaAdaptiveReliefField(@builtin(global_invocation_id) gid:vec3u){
 if(gid.y!=0u||gid.z!=0u||gid.x>=${count}u){return;}
 let p=qaAdaptiveFieldPoints[gid.x];
 qaAdaptiveFieldResults[gid.x]=vec4f(globalReliefField(p.xyz),p.w,1.0,0.0);
}`,'qaAdaptiveReliefField');
  const mutant=source.replace('vec4f(globalReliefField(p.xyz),p.w','vec4f(globalReliefField(p.xyz)+1.0,p.w');assert.notEqual(mutant,source);
  return {source,mutant,field,uniforms,points,count,triangles:mesh.packet.triCount,
    metadata:{sourceSHA256:mesh.metadata.sourceSHA256,triangleCount:mesh.packet.triCount,count,rowsPerTriangle:9,
      rowOrder:'three barycentric offset holdouts, each [-0.1,0,+0.1] metres along tile up',
      geometry:'actual uploaded F32 adaptive triangles plus F64 query anchor, final input position cast once to F32',
      onMeshTargetMeters:.05,cpuGpuTargetMeters:.01,replacementAccepted:false}};
}

export function checkAdaptiveReliefField(fixture,bytes){
  assert.equal(bytes.length,(fixture.count+3)*16);let maxCpuGpuDifference=0,maxOnMeshField=0,below=0,above=0;
  for(let i=0;i<fixture.count;i++){
    const value=bytes.readFloatLE(i*16),expected=fixture.points[i*4+3];assert.ok(Number.isFinite(value));
    assert.equal(bytes.readFloatLE(i*16+4),expected);assert.equal(bytes.readFloatLE(i*16+8),1);assert.equal(bytes.readFloatLE(i*16+12),0);
    maxCpuGpuDifference=Math.max(maxCpuGpuDifference,Math.abs(value-expected));
    if(i%3===1)maxOnMeshField=Math.max(maxOnMeshField,Math.abs(value));
    else if(i%3===0&&value<0)below++;else if(i%3===2&&value>0)above++;
  }
  for(let at=fixture.count*16;at<bytes.length;at+=4)assert.equal(bytes.readUInt32LE(at),0xdeadbeef);
  return {maxCpuGpuDifference,maxOnMeshField,below,above,points:fixture.count,
    sampledFieldAccepted:maxOnMeshField<=.05&&maxCpuGpuDifference<=.01&&below===fixture.count/3&&above===fixture.count/3,
    replacementAccepted:false,scope:'Finite uploaded-mesh GPU field residual/sign checks only; no continuous surface, first roots, raster, physics or FPS acceptance.'};
}

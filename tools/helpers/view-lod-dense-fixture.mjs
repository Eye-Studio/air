import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildViewLodRayFixture} from './view-lod-ray-fixture.mjs';

export async function buildViewLodDenseFixture(){
  const f=await buildViewLodRayFixture(),v=f.metadata.view,count=v.width*v.height,input=new Float32Array(count*8);
  const scale=Math.tan(v.fov*Math.PI/360);
  for(let y=0;y<v.height;y++)for(let x=0;x<v.width;x++){
    const dx=(x+.5-v.width/2)/v.height*scale,dy=-(y+.5-v.height/2)/v.height*scale;
    const direction=v.forward.map((a,k)=>a+v.right[k]*dx+v.up[k]*dy),length=Math.hypot(...direction);
    input.set([...f.input.slice(0,3),.001,...direction.map(a=>Math.fround(a/length)),4000],(y*v.width+x)*8);
  }
  const window={};vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector,range=selector.functionRange(f.canonicalSource,'intersectGlobalReliefDistance');
  const end='  return miss;\n}';assert.ok(range.text.endsWith(end));
  const marked=range.text.slice(0,-end.length)+'  return -2.0;\n}';
  const instrumented=f.canonicalSource.slice(0,range.start)+marked+f.canonicalSource.slice(range.end);
  const source=selector.selectStageModuleSource(instrumented+`
@group(1) @binding(30) var<storage,read> qaDenseRays:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> qaDenseResults:array<vec4f>;
@compute @workgroup_size(64) fn qaDenseTerrainImage(@builtin(global_invocation_id) gid:vec3u){
 if(gid.y!=0u||gid.z!=0u||gid.x>=${count}u){return;}
 let a=qaDenseRays[gid.x*2u];let b=qaDenseRays[gid.x*2u+1u];
 let t=intersectGlobalReliefDistance(a.xyz,b.xyz,a.w,b.w);
 var field=0.0;var normal=vec3f(0.0);var status=0.0;
 if(t>0.0){let point=a.xyz+b.xyz*t;field=globalReliefField(point);normal=globalReliefNormal(point);status=1.0;}
 if(t == -2.0){status=2.0;}
 qaDenseResults[gid.x*2u]=vec4f(t,field,status,1.0);
 qaDenseResults[gid.x*2u+1u]=vec4f(normal,1.0);
}`,'qaDenseTerrainImage');
  for(let i=0;i<f.count;i++){
    const r=f.metadata.references[i],at=(Math.floor(r.py)*v.width+Math.floor(r.px))*8;
    for(let k=0;k<8;k++)assert.equal(input[at+k],f.input[i*12+k]);
  }
  return {...f,source,input,count,outputBytes:(count+3)*32,workgroups:Math.ceil(count/64),
    metadata:{view:v,count,rangeMeters:4000,canonicalFunction:range.text,instrumentedFunction:marked,
      instrumentation:'Only terminal iteration-exhaustion return changes -1 to -2; arithmetic/branches unchanged.',
      ordinaryAccepted:false}};
}

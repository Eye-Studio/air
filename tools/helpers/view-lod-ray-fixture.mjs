import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import vm from 'node:vm';
import {loadRocketEvidence} from '../../tests/helpers/rocket-evidence-cas.mjs';
import {createTerrainProjectedError} from '../../engine/world/terrain-projected-error.mjs';
import {createTerrainFrustumError} from '../../engine/world/terrain-frustum-error.mjs';
import {createPackedReliefSurface} from '../../engine/world/packed-relief-surface.mjs';
import {prepareAdaptivePackedReliefTile} from '../../engine/world/packed-relief-tile-adaptive.mjs';
import {createRebasedStaticMeshQuery} from '../../engine/render/rebased-static-mesh-query.mjs';
import {describeAdaptiveReliefRhiPatch} from './adaptive-relief-rhi-patch.mjs';
import {bruteStaticMesh} from '../static-mesh-query-gpu.mjs';
import {loadRayTransport} from '../../tests/helpers/ray-transport.mjs';

export async function buildViewLodRayFixture({errorPolicy='projected'}={}){
  assert.ok(['projected','frustum'].includes(errorPolicy));
  const zip=readFileSync(new URL('../../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),'b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5');
  const files=unzipSync(zip),json=n=>JSON.parse(Buffer.from(files['probe/'+n]));
  const m=json('fixture.json'),s=json('input-settings.json'),field=Buffer.from(files['probe/global-relief.bin']);
  const packet=new Float32Array(Uint8Array.from(field).buffer),xyz=p=>[p.x,p.y,p.z];
  const evidence=loadRocketEvidence(new URL('../../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
  const captured=n=>evidence.blob(evidence.archive.cases.composed.files['probe/'+n]);
  const uniforms=Buffer.from(captured('uniforms.bin'));assert.equal(uniforms.length,496);
  const u=new Float32Array(Uint8Array.from(uniforms).buffer);
  u.set(xyz(s.view.camPos),4);u.set(xyz(s.view.bodyCenter),56);u[59]=s.view.cameraHeight;u[89]=s.frame.gravityBodyRadius??m.radius;
  const descriptor=describeAdaptiveReliefRhiPatch({frame:u,metadata:m,scene:{relief:packet}});
  const view={cameraPosition:xyz(s.view.camPos),forward:xyz(s.view.camForward),right:xyz(s.view.camRight),up:xyz(s.view.camUp),
    width:s.view.width,height:s.view.height,fov:s.frame.fov,pixels:.25,minimumMeters:.05,maximumMeters:1};
  const result=prepareAdaptivePackedReliefTile({...descriptor,surface:createPackedReliefSurface(packet),
    triangleErrorLimit:(errorPolicy==='frustum'?createTerrainFrustumError:createTerrainProjectedError)(view)});
  assert.equal(result.status,'sampled-local-target-met');
  const tile=result.tile,mesh=createRebasedStaticMeshQuery({meshes:[{...tile.mesh,materialIndex:0}],...tile.frame,queryOrigin:tile.frame.anchor});
  const rows=[],references=[],surface=createPackedReliefSurface(packet),scale=Math.tan(view.fov*Math.PI/360);
  for(let y=0;y<11;y++)for(let x=0;x<17;x++){
    const px=Math.floor((x+.5)*view.width/17)+.5,py=Math.floor((y+.5)*view.height/11)+.5;
    const dx=(px-view.width/2)/view.height*scale,dy=-(py-view.height/2)/view.height*scale;
    let direction=view.forward.map((v,k)=>v+view.right[k]*dx+view.up[k]*dy),n=Math.hypot(...direction);
    direction=direction.map(v=>Math.fround(v/n));const origin=Array.from(u.slice(4,7));
    const local=Float32Array.from([...origin.map((v,k)=>v-tile.frame.anchor[k]),.001,...direction,4000]);
    const hit=bruteStaticMesh(mesh.packet,local),t=hit?.triangle>=0?hit.t:-1;
    const limit=t>0?tile.triangleErrorLimits[hit.triangle]:-1;
    let normalCosine=null;
    if(t>0){const at=mesh.packet.triangleOffset+hit.triangle*16,p=mesh.packet.data;
      const a=[0,1,2].map(k=>p[at+3+k]-p[at+k]),b=[0,1,2].map(k=>p[at+6+k]-p[at+k]);
      const n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],length=Math.hypot(...n);
      normalCosine=Math.abs(n.reduce((s,v,k)=>s+v*direction[k],0)/length);
    }
    const point=origin.map((v,k)=>Math.fround(v+Math.fround(direction[k]*t)));
    const expected=t>0?surface.samplePosition(point,descriptor.frame).field:0;
    rows.push(...origin,.001,...direction,4000,Math.fround(t),Math.fround(limit),Math.fround(expected),0);
    references.push({px,py,triangle:hit?.triangle??-1,t,limit,normalCosine});
  }
  const window={};vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const count=references.length;
  const transport=await loadRayTransport('glass');
  const canonical=transport.manifest.buildRayPassWGSL(transport.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,
    orbitalGeometry:false,primaryWater:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
  const source=window.EngineWgslModuleSelector.selectStageModuleSource(canonical+`
@group(1) @binding(30) var<storage,read> qaLodRays:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> qaLodResults:array<vec4f>;
@compute @workgroup_size(64) fn qaLodViewRoots(@builtin(global_invocation_id) gid:vec3u){
 if(gid.y!=0u||gid.z!=0u||gid.x>=${count}u){return;}
 let a=qaLodRays[gid.x*3u];let b=qaLodRays[gid.x*3u+1u];let c=qaLodRays[gid.x*3u+2u];
 let t=intersectGlobalReliefDistance(a.xyz,b.xyz,a.w,b.w);
 var meshField=0.0;var rootField=0.0;
 if(c.x>0.0){meshField=globalReliefField(a.xyz+b.xyz*c.x);}
 if(t>0.0){rootField=globalReliefField(a.xyz+b.xyz*t);}
 qaLodResults[gid.x]=vec4f(t,rootField,meshField,1.0);
}`,'qaLodViewRoots');
  const mutant=source.replace('vec4f(t,rootField,meshField,1.0)','vec4f(t,rootField,meshField+1.0,1.0)');assert.notEqual(source,mutant);
  return {source,mutant,canonicalSource:canonical,uniforms:Buffer.from(u.buffer),field,input:Float32Array.from(rows),count,tile,mesh,
    metadata:{view,references,lod:{...result,tile:{metadata:tile.metadata}},
      fieldTargetSlackMeters:.01,cpuGpuFieldToleranceMeters:.01,ordinaryAccepted:false,
      sourceSHA256:createHash('sha256').update(source).digest('hex'),
      sourceArchives:{fullRhi:'b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5',uniforms:evidence.manifest.sha256}}};
}

export function checkViewLodRays(f,bytes){
  assert.equal(bytes.length,(f.count+3)*16);let common=0,meshMisses=0,canonicalMisses=0,maxFieldRatio=0,maxCpuGpuFieldError=0,maxDepthDifference=0,maxRootField=0,worstDepthRay=null;
  for(let i=0;i<f.count;i++){
    const t=bytes.readFloatLE(i*16),rootField=bytes.readFloatLE(i*16+4),field=bytes.readFloatLE(i*16+8),at=i*12;
    assert.ok([t,rootField,field].every(Number.isFinite));assert.equal(bytes.readFloatLE(i*16+12),1);
    if(t>0)maxRootField=Math.max(maxRootField,Math.abs(rootField));else canonicalMisses++;
    if(f.input[at+8]<=0){meshMisses++;continue;}
    if(t>0){common++;const difference=Math.abs(t-f.input[at+8]);
      if(difference>maxDepthDifference){maxDepthDifference=difference;worstDepthRay={index:i,...f.metadata.references[i],
        canonicalT:t,meshT:f.input[at+8],rootField,meshField:field};}}
    maxFieldRatio=Math.max(maxFieldRatio,Math.abs(field)/(f.input[at+9]+.01));
    maxCpuGpuFieldError=Math.max(maxCpuGpuFieldError,Math.abs(field-f.input[at+10]));
  }
  for(let i=f.count*16;i<bytes.length;i+=4)assert.equal(bytes.readUInt32LE(i),0xdeadbeef);
  return {common,meshMisses,canonicalMisses,maxFieldRatio,maxCpuGpuFieldError,maxDepthDifference,maxRootField,worstDepthRay,
    sampledAccepted:common>0&&common===f.count-meshMisses&&maxFieldRatio<=1&&maxCpuGpuFieldError<=.01,
    ordinaryAccepted:false,scope:'Sampled canonical view rays and local mesh field only; depth differences observed, not a continuous/first-root/normal/image/physics/FPS certificate.'};
}

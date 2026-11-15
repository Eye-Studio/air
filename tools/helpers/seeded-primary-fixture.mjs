import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from '../../tests/helpers/ray-transport.mjs';
import {withRasterSeededPrimary} from '../../shaders/webgpu/raster-seeded-primary.mjs';
export async function buildSeededPrimaryFixture(){
  const h=await loadRayTransport('glass'),window={};vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector;
  const canonical=h.manifest.buildRayPassWGSL(h.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,
    orbitalGeometry:false,primaryWater:false,dryWaterSource:true,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
  const candidate=withRasterSeededPrimary(canonical,selector.functionRange);
  const source=selector.selectStageModuleSource(candidate+`
@group(1) @binding(30) var<storage,read_write> qaSeedOutput:array<vec4f>;
@compute @workgroup_size(16) fn qaSeededPrimary(@builtin(global_invocation_id) gid:vec3u){
 if(gid.y!=0u||gid.z!=0u||gid.x>=16u){return;}
 let i=gid.x;var seed=makeHit();seed.t=10.0;seed.normal=vec3f(0.0,1.0,0.0);seed.color=vec3f(0.2);seed.roughness=0.8;seed.isGravityBody=1.0;
 var admitted=true;var x=30.0;if(i<4u){x=f32(i)*10.0;}
 if(i==4u){admitted=false;}if(i==5u){seed.t=bitcast<f32>(0x7fc00000u|gid.y);}
 if(i==6u){seed.normal=vec3f(0.0);}if(i==7u){seed.color=vec3f(-1.0);}
 if(i==8u){seed.emission=1.0;}if(i==9u){seed.isCharacter=1.0;}
 if(i==10u){seed.uv.x=bitcast<f32>(0x7fc00000u|gid.y);}if(i==11u){seed.sphereId=0.0;}
 if(i==12u){seed.isWater=1.0;}if(i==13u){seed.t=bitcast<f32>(0x7f800000u|gid.y);}
 if(i==14u){x=0.0;seed.t=4.0;}if(i==15u){x=20.0;seed.t=5.0;}
 let result=traceCoveredPrimaryWithTerrainSeed(vec3f(x,0.0,0.0),vec3f(0.0,0.0,1.0),seed,admitted);
 qaSeedOutput[i]=vec4f(result.hit.t,result.hit.isGravityBody,result.hit.sphereId,select(0.0,1.0,result.resolved));
}`,'qaSeededPrimary');
  assert.ok(!source.includes('fn intersectGravityBodyHit('));assert.ok(!source.includes('fn intersectGlobalReliefDistance('));
  const uniforms=new Float32Array(124);uniforms[0]=16;uniforms[1]=1;uniforms[7]=70;uniforms[27]=2;uniforms[31]=1;uniforms[89]=6371000;
  const spheres=new Float32Array(32*16);spheres.set([0,0,5,1,1,0,0,.2,.3,0,0,0]);spheres.set([10,0,20,1,0,0,1,.2,.3,0,0,0],16);
  const boxes=new Float32Array(32*24);boxes.set([20,0,6,1,1,0,0,1,0,1,0,1,0,0,1,0,0,1,0,.6,0,0,0,0]);
  const declarations=[...source.matchAll(/@group\(0\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g)]
    .filter(m=>selector.maskStageComments(source.replace(m[0],'')).split(/\W+/).includes(m[3]))
    .map(m=>({binding:Number(m[1]),address:m[2]??null,name:m[3],type:m[4]}));
  return {source,canonicalSource:canonical,uniforms,spheres,boxes,declarations,count:16,expected:[[4,0,0,1],[10,1,-1,1],[5,0,-1,1],[10,1,-1,1],...Array.from({length:10},()=>[-1,0,-1,0]),[4,0,0,1],[5,0,-1,1]]};
}
export function checkSeededPrimary(f,bytes){
  assert.equal(bytes.length,(f.count+3)*16);
  for(let i=0;i<f.count;i++)for(let k=0;k<4;k++)assert.equal(bytes.readFloatLE(i*16+k*4),f.expected[i][k],`Case ${i} lane ${k}`);
  for(let p=f.count*16;p<bytes.length;p+=4)assert.equal(bytes.readUInt32LE(p),0xdeadbeef);
  return {primitiveCases:6,unresolvedCases:10,foregroundSphere:true,foregroundBox:true,behindObjectRejected:true,equalDepthObjectsWin:true,
    canonicalPlanetQueryInStage:false,ordinaryAccepted:false,scope:'Actual canonical object-query stage with synthetic sphere/box layout and character visibility off; no live character, fallback dispatch, full image or FPS acceptance.'};
}

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildSeededPrimaryFixture} from './seeded-primary-fixture.mjs';
import {captureRasterSeedFrame} from '../../engine/render/raster-seed-frame.mjs';
import {createRasterSeedReaderWGSL,createRasterSeedDispatches} from '../../shaders/webgpu/raster-seed-dispatch.mjs';
import {RASTER_SEED_VALIDATION_WGSL} from '../../shaders/webgpu/raster-seeded-primary.mjs';
export async function buildSeedMaskFixture(){
  const base=await buildSeededPrimaryFixture(),window={};vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector,uniforms=new Float32Array(124);uniforms.set([4,2,0,0]);uniforms[7]=70;
  uniforms[57]=-6371000;uniforms[89]=6371000;uniforms.set([0,0,1],72);uniforms.set([1,0,0],76);uniforms.set([0,1,0],80);
  const contract=captureRasterSeedFrame({uniforms,targetWidth:4,targetHeight:2,viewport:{x:0,y:0,width:4,height:2},sourceGeneration:1,targetGeneration:1,viewSlot:0});
  const metadata=contract.metadata(),hit=new Float32Array(32),albedo=new Float32Array(32),material=new Float32Array(32);
  for(let i=0;i<8;i++){hit.set([0,1,0,10],i*4);albedo.set([.2,.3,.4,0],i*4);material.set([.82,0,129,-1],i*4);}
  hit[7]=-1;hit.fill(0,8,11);material[14]=128;albedo[20]=-1;hit[27]=NaN;albedo[31]=.2;
  const source=base.canonicalSource+RASTER_SEED_VALIDATION_WGSL+createRasterSeedReaderWGSL()+`
@group(1) @binding(30) var<storage,read_write> qaSeedWrites:array<atomic<u32>>;
@compute @workgroup_size(8) fn qaMaskCovered(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=8u||gid.y!=0u||gid.z!=0u){return;}
 let seed=rasterTerrainSeedAt(vec2i(i32(gid.x%4u),i32(gid.x/4u)),vec2u(4u,2u));
 if(!rasterSeedValid(seed)){return;}atomicAdd(&qaSeedWrites[gid.x*4u],1u);atomicStore(&qaSeedWrites[gid.x*4u+1u],1u);
}
@compute @workgroup_size(8) fn qaMaskFallback(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=8u||gid.y!=0u||gid.z!=0u){return;}
 let seed=rasterTerrainSeedAt(vec2i(i32(gid.x%4u),i32(gid.x/4u)),vec2u(4u,2u));
 if(rasterSeedValid(seed)){return;}atomicAdd(&qaSeedWrites[gid.x*4u],1u);atomicStore(&qaSeedWrites[gid.x*4u+2u],1u);
}
`;
  const cases=['valid','stale-camera','disabled','wrong-extent','wrong-texture','wrong-viewport','stale-fov','stale-coverage','stale-ray-sign','reverse-order'].map(name=>{
    const frame=uniforms.slice(),meta=metadata.slice();if(name==='stale-camera')frame[4]=1;if(name==='disabled')meta[2]=0;
    if(name==='wrong-extent')meta[0]=5;if(name==='wrong-viewport')meta[4]=1;if(name==='stale-fov')frame[7]=71;
    if(name==='stale-coverage')frame[107]=1;if(name==='stale-ray-sign')frame[119]=1;
    return {name,frame,meta,covered:name==='valid'||name==='reverse-order'?[0,4]:[],reverse:name==='reverse-order',wrongTexture:name==='wrong-texture'};
  });
  return {covered:selector.selectStageModuleSource(source,'qaMaskCovered'),fallback:selector.selectStageModuleSource(source,'qaMaskFallback'),
    realModules:createRasterSeedDispatches(base.canonicalSource,selector),uniforms,metadata,hit,albedo,material,cases};
}
export function checkSeedMask(f,name,bytes){
  const c=f.cases.find(c=>c.name===name);assert.ok(c);assert.equal(bytes.length,11*16);
  for(let i=0;i<8;i++){
    assert.equal(bytes.readUInt32LE(i*16),1,'Exactly one dispatch must own each pixel');
    assert.equal(bytes.readUInt32LE(i*16+4),c.covered.includes(i)?1:0);
    assert.equal(bytes.readUInt32LE(i*16+8),c.covered.includes(i)?0:1);assert.equal(bytes.readUInt32LE(i*16+12),0xdeadbeef);
  }
  for(let p=8*16;p<bytes.length;p+=4)assert.equal(bytes.readUInt32LE(p),0xdeadbeef);
  return {name,covered:c.covered.length,fallback:8-c.covered.length,everyPixelExactlyOnce:true,ordinaryAccepted:false};
}

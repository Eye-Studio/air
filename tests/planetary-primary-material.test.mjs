import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRigidPrimaryWGSL, createRigidPrimaryHitDecodeWGSL } from '../shaders/webgpu/rigid-primary.mjs';
import { RIGID_PRO_SURFACE_WGSL } from '../shaders/webgpu/rigid-pro-surface.mjs';
import { RIGID_BRDF_WGSL } from '../shaders/webgpu/rigid-surface.mjs';
import { createRigidPrimaryPass } from '../rhi/rigid-primary-pass.mjs';
import { createRigidProPass } from '../rhi/rigid-pro-pass.mjs';

// Pre-capability shader body: byte equality, not merely matching default flags.
const legacy = RIGID_PRO_SURFACE_WGSL.slice(0, RIGID_PRO_SURFACE_WGSL.indexOf(RIGID_BRDF_WGSL)) + `
struct PrimaryOutput { @location(0) albedo:vec4f, @location(1) hit:vec4f, @location(2) material:vec4f, };
@fragment fn fsMain(input:Surface)->PrimaryOutput {
 let distance=length(input.position-frame.camera.xyz);
 let sceneDistance=textureLoad(sceneHit,vec2i(input.clip.xy),0).w;
 if(sceneDistance>0.0 && distance>sceneDistance+0.003){discard;}
 let albedo=textureSample(colorMap,colorSampler,input.uv).rgb;
 var out:PrimaryOutput;
 out.albedo=vec4f(albedo,frame.ambient.w);
 out.hit=vec4f(normalize(input.normal),distance);
 // Bit128: static raster MATERIAL; not bit16 late-lit repair/bit64 motion.
 out.material=vec4f(frame.lightDirection.w,frame.lightRadiance.w,128.0,-1.0);
 return out;
}
`;
function mock() {
  const modules=[],pipelines=[],writes=[];
  const device={createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
    createShaderModule:d=>(modules.push(d),{getCompilationInfo:async()=>({messages:[]})}),
    createRenderPipelineAsync:async d=>(pipelines.push(d),{}),createBuffer:d=>({...d,destroy(){}}),
    queue:{writeBuffer:(b,o,data)=>writes.push(data.slice())}};
  const encoder={beginRenderPass:()=>Object.fromEntries(['setPipeline','setBindGroup','setViewport','setScissorRect',
    'setVertexBuffer','setIndexBuffer','drawIndexed','end'].map(k=>[k,()=>{}]))};
  return {device,encoder,modules,pipelines,writes};
}

test('ray-plane owner packs private viewport and refuses unsupported cameras',async()=>{
  const f=mock(),owner=await createRigidPrimaryPass(f.device,{planetMaterial:true,rayPlaneDepth:true});
  const mesh=owner.upload({positions:[0,0,2,1,0,2,0,1,2],normals:[0,0,-1,0,0,-1,0,0,-1],
    uvs:[0,0,1,0,0,1],indices:[0,1,2]}, {}, {});
  const frame=new Float32Array(104),options={frame,viewport:{x:7,y:3,width:65,height:65},
    primaryMaterial:{roughness:.82,reflectivity:0,emission:0},
    albedoView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{}};
  owner.beginFrame();owner.encode(f.encoder,mesh,options);
  const written=f.writes.find(a=>a.length===104);
  assert.deepEqual(Array.from(written.slice(96,101)),[65,65,0,7,3]);
  assert.ok(frame.every(v=>v===0));
  frame[48]=1;assert.throws(()=>owner.encode(f.encoder,mesh,options),/camera-relative/);
  for(const opts of [{rayPlaneDepth:true},{planetMaterial:true,rayPlaneDepth:true,metersPerUnit:1000},
    {planetMaterial:true,rayPlaneDepth:1}]){
    const g=mock();await assert.rejects(createRigidPrimaryPass(g.device,opts));assert.equal(g.modules.length,0);
  }
  owner.dispose();
});
test('default shader bytes preserved; planetary branch changes only explicit albedo and flag',()=>{
  assert.equal(createRigidPrimaryWGSL(),legacy);
  assert.equal(createRigidPrimaryWGSL({planetMaterial:false}),legacy);
  const planet=createRigidPrimaryWGSL({planetMaterial:true});
  assert.equal(planet.replace('.rgb*0.68;','.rgb;').replace('129.0,-1.0);','128.0,-1.0);'),legacy);
  assert.equal(createRigidPrimaryWGSL({planetMaterial:true,scaledMetricDepth:true}),
    planet.replace('length(input.position-frame.camera.xyz)','(length(input.position-frame.camera.xyz)*frame.camera.w)'));
});
test('decoder admits exact128/129 only and changes only gravity classification',()=>{
  const source=createRigidPrimaryHitDecodeWGSL();
  assert.match(source,/return flags==128\.0\|\|flags==129\.0;/);
  assert.match(source,/select\(0\.0,1\.0,h2.z==129\.0\),0\.0,0\.0,0\.0,vec2f\(0\.0\),-1\.0/);
  assert.doesNotMatch(source,/&128u/);
});
test('pass forwards capability without altering layout or caller material uniforms',async()=>{
  const f=mock(),owner=await createRigidPrimaryPass(f.device,{planetMaterial:true});
  assert.equal(f.modules[0].code,createRigidPrimaryWGSL({planetMaterial:true}));
  const mesh=owner.upload({positions:[0,0,2,1,0,2,0,1,2],normals:[0,0,-1,0,0,-1,0,0,-1],
    uvs:[0,0,1,0,0,1],indices:[0,1,2]}, {}, {});
  const frame=new Float32Array(104), material={roughness:.82,reflectivity:0,emission:0};
  owner.beginFrame();owner.encode(f.encoder,mesh,{frame,primaryMaterial:material,
    viewport:{x:0,y:0,width:16,height:16},albedoView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{}});
  const actual=f.writes.find(a=>a.length===104);
  assert.equal(actual[55],Math.fround(.82));assert.equal(actual[59],0);assert.equal(actual[63],0);
  assert.ok(frame.every(v=>v===0));
  const g=mock(),base=await createRigidPrimaryPass(g.device);
  assert.equal(f.pipelines[0].primitive.cullMode,'none');
  assert.equal(g.pipelines[0].primitive.cullMode,'back');
  assert.deepEqual(f.pipelines[0].fragment.targets,g.pipelines[0].fragment.targets);
  assert.deepEqual(f.pipelines[0].layout,g.pipelines[0].layout);
  owner.dispose();base.dispose();
});
test('boolean and primary-only capability admission precedes GPU factory calls',async()=>{
  for(const planetMaterial of [0,1,null,'true']) {
    assert.throws(()=>createRigidPrimaryWGSL({planetMaterial}),/capability/);
    await assert.rejects(createRigidPrimaryPass({}, {planetMaterial}),/capability/);
    await assert.rejects(createRigidProPass({}, {primaryOpaque:true,primaryPlanetMaterial:planetMaterial}),/capability/);
  }
  await assert.rejects(createRigidProPass({}, {primaryPlanetMaterial:true}),/unlit primary/);
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('explicit shader variants validate through Naga when coordinator runs this suite',
  {skip:!existsSync(validator)},()=>{
    for(const planetMaterial of [false,true])for(const scaledMetricDepth of [false,true]) {
      const r=spawnSync(validator,[],{input:createRigidPrimaryWGSL({planetMaterial,scaledMetricDepth}),
        encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
    }
  });

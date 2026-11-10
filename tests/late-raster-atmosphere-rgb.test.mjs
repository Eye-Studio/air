import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createLateRasterAtmosphereWGSL} from '../shaders/webgpu/late-raster-atmosphere.mjs';
import {createLateRasterAtmospherePass} from '../rhi/late-raster-atmosphere.mjs';

const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
  lineLighting:false,globalRelief:false,cloudTransport:false,pruneStageFunctions:false,primarySkyDeferred:false};
const typed=h.window.EngineAtmosphereTransport.createProvider(h.ray);
const sources=Object.fromEntries([['legacy',h.ray],['typed',typed]].map(([name,ray])=>{
  const source=h.manifest.buildRayPassWGSL(ray,'atmosphere',params);
  return [name,{source,code:createLateRasterAtmosphereWGSL(source,selector)}];
}));

for(const [name,{source,code}] of Object.entries(sources))test(`${name}: canonical producer, guards, bindings and staged alpha stay intact`,()=>{
  for(const fn of ['integrateAtmosphereSegment','integrateAtmosphereToResolvedSurface','atmosphereDensity','opticalDepthToSun'])
    assert.equal(selector.functionRange(code,fn).text,selector.functionRange(source,fn).text,fn);
  assert.deepEqual(code.match(/@group\([^\n]+/g),sources.legacy.code.match(/@group\([^\n]+/g));
  const entry=selector.functionRange(code,'atmosphereMain').text;
  for(const guard of ['gid.z!=0u||any(gid.xy>=vec2u(uResolution()))',
    'u32(pixel.x)>=dims.x||u32(pixel.y)>=dims.y','f32(i32(flags+0.01)/16)%2.0',
    'if(late<0.5){return;}','hit.t>0.0&&u.atmosphereParams.z>0.5&&!waterContains(uCamPos())',
    'vec4f(color,staged.a)'])assert.ok(entry.includes(guard),guard);
  assert.equal((entry.match(/integrateAtmosphereToResolvedSurface\(/g)||[]).length,1);
  assert.doesNotMatch(code,/fn (?:applyProEffectsAtmos|localFogScatter|lensFlare)\b/);
  if(name==='typed'){
    assert.match(entry,/color=color\*layer.transmission\+layer.scatter;/);
    assert.doesNotMatch(entry,/layer\.(?:a|rgb)\b/);
  }else{
    assert.match(entry,/color=color\*\(1.0-layer.a\)\+layer.rgb;/);
    assert.doesNotMatch(entry,/layer\.(?:transmission|scatter)\b/);
  }
});

test('pairing follows the producer signature, rejects unsupported or duplicate producers',()=>{
  const source=sources.legacy.source;
  const producer=selector.functionRange(source,'integrateAtmosphereToResolvedSurface').text;
  assert.throws(()=>createLateRasterAtmosphereWGSL(source.replace(producer,producer.replace('-> vec4f','-> vec3f')),selector),
    /Unsupported late raster atmosphere return signature/);
  assert.throws(()=>createLateRasterAtmosphereWGSL(source+producer,selector),/Expected one/);
  assert.throws(()=>createLateRasterAtmosphereWGSL(source+selector.functionRange(source,'atmosphereMain').text,selector));
  // An unrelated declaration must not select the typed consumer for a vec4 producer.
  const extra='struct AtmosphereTransport { scatter: vec3f, transmission: vec3f, }\n';
  assert.equal(selector.functionRange(createLateRasterAtmosphereWGSL(extra+source,selector),'atmosphereMain').text,
    selector.functionRange(sources.legacy.code,'atmosphereMain').text);
});

test('RHI selects runtime provider once and borrows layouts, groups and lifecycle',async()=>{
  const sceneLayout=[],targetLayout=[],sceneGroup={},targetGroup={},pipeline={};
  const layouts=[],events=[];let providerCalls=0,builtCode;
  const root={...h.window,EngineWebGPUProPipelines:{getProResourceContracts:()=>({sceneLayout,layouts:{atmosphere:targetLayout}})},
    EngineRayPassManifest:{
      createRuntimeRaySourceProvider(raw){assert.equal(raw,h.ray);providerCalls++;return typed;},
      buildRayPassWGSL(ray,pass,options){assert.equal(ray,typed);assert.equal(pass,'atmosphere');assert.deepEqual(options,params);
        return h.manifest.buildRayPassWGSL(ray,pass,options);},
    }};
  const device={
    createBindGroupLayout({entries}){const layout={entries};layouts.push(layout);return layout;},
    createShaderModule({code}){builtCode=code;return {getCompilationInfo:async()=>({messages:[]})};},
    createPipelineLayout({bindGroupLayouts}){assert.deepEqual(bindGroupLayouts,layouts);return {};},
    async createComputePipelineAsync({compute}){assert.equal(compute.entryPoint,'atmosphereMain');return pipeline;},
  };
  const owner=await createLateRasterAtmospherePass(device,{root,maxSpheres:32});
  assert.equal(providerCalls,1);assert.equal(builtCode,sources.typed.code);
  assert.equal(layouts[0].entries,sceneLayout);assert.equal(layouts[1].entries,targetLayout);
  const pass={setPipeline(p){assert.equal(p,pipeline);},setBindGroup(i,g){assert.equal(g,[sceneGroup,targetGroup][i]);},
    dispatchWorkgroups(...dims){events.push(dims);},end(){events.push('end');}};
  const encoder={beginComputePass(){events.push('begin');return pass;}};
  const view={sceneGroup,targetGroup,width:17,height:9};
  owner.encode(encoder,view);assert.deepEqual(events,['begin',[3,2],'end']);
  assert.throws(()=>owner.encode(encoder,{...view,width:0}),/view\/resources required/);
  pass.dispatchWorkgroups=()=>{throw Error('dispatch failed');};
  assert.throws(()=>owner.encode(encoder,view),/dispatch failed/);assert.equal(events.at(-1),'end');
  owner.dispose();owner.dispose();assert.throws(()=>owner.encode(encoder,view),/disposed/);
});

const validator=process.env.AIR_WGSL_VALIDATOR||fileURLToPath(new URL(
  '../native/target/debug/wgsl-validate'+(process.platform==='win32'?'.exe':''),import.meta.url));
for(const [name,{code}] of Object.entries(sources))test(`actual Naga: dry ${name} late-raster module (no GPU execution)`,
  {skip:existsSync(validator)?false:'Existing Naga validator unavailable'},()=>{
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr||result.stdout);
    assert.match(result.stdout,/PASS Naga; no GPU pipeline or dispatch executed/);
  });

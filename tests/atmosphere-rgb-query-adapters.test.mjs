import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildResolvedSkySource} from '../shaders/webgpu/sky-query-resolved.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {applySecondaryTransportOrigins} from '../shaders/webgpu/secondary-transport-origins.mjs';

const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray),selector=h.window.EngineWgslModuleSelector;
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false};
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate'+(process.platform==='win32'?'.exe':''),import.meta.url));
function validate(source,name) {
  const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,name+'\n'+result.stderr);
}

test('current slow Specular Solar admits existing RGB resolved-root boundary', async t=>{
    const graph=h.manifest.buildSpecularTransportWGSL(ray,{
      maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
      lineLighting:true,globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,
      reliefDirectionalBounds:true,solarParentDirectionalBounds:true,
      reliefSourceCapability:'point-pair-v3-v4',cooperativeAtmosphere:false,
    });
    const base=graph.files['specular-solar-lighting.wgsl'];
    assert.equal(typeof base,'string');
    assert.equal(createHash('sha256').update(base).digest('hex'),
      'f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3',
      'Recheck retained slow-module provenance before changing this pin');
    const resolved=buildResolvedSkySource(base,selector);
    const integration=selector.functionRange(resolved,'bodyQueryIntegrateAtmosphereSegment').text;
    assert.match(integration,/-> AtmosphereTransport/);
    assert.match(integration,/if \(solarIrradiance\(u.sunDirIntensity.w\) > 0.0\)/);
    const restored=integration
      .replace('fn bodyQueryIntegrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool, recordIndex: u32)',
        'fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool)')
      .replace('skyFirstRoots[recordIndex * 2u]',
        'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
      .replace('bodyQueryOpticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, skyVolumeRoots[recordIndex * 12u + u32(i)])',
        'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)');
    assert.equal(restored,selector.functionRange(base,'integrateAtmosphereSegment').text);
    const source=resolved+`
var<private> skyFirstRoots:array<f32,2>;
var<private> skyVolumeRoots:array<f32,12>;
@group(3) @binding(0) var<storage,read_write> specularRootResult:array<vec4f>;
@compute @workgroup_size(1) fn specularRootCheck(){
  specularRootResult[0]=vec4f(bodyQuerySkyColor(vec3f(0.,1.,0.),0.,0u),1.);
}`;
    const selected=selector.selectStageModuleSource(source,'specularRootCheck');
    assert.doesNotMatch(selected,/\bfn intersectGravityBody\(/);
    await t.test('selected current Specular closure passes Naga',
      {skip:!existsSync(validator)},()=>validate(selected,'actual slow Specular resolved sky'));
  });

test('resolved roots retain RGB transport and compile their actual sky consumer',
  {skip:!existsSync(validator)},()=>{
    const base=h.manifest.buildRayPassWGSL(ray,'direct',params);
    const source=buildResolvedSkySource(base,selector)+`
var<private> skyFirstRoots:array<f32,2>;
var<private> skyVolumeRoots:array<f32,12>;
@group(3) @binding(0) var<storage,read_write> rgbRootResult:array<vec4f>;
@compute @workgroup_size(1) fn rgbRootCheck(){
  let color=bodyQuerySkyColor(vec3f(0.,1.,0.),0.,0u);
  rgbRootResult[0]=vec4f(color,1.);
}`;
    assert.match(source,/bodyQueryIntegrateAtmosphereSegment[^]+?-> AtmosphereTransport/);
    validate(selector.selectStageModuleSource(source,'rgbRootCheck'),'resolved sky roots');
  });

test('direct staged query prefixes return void and preserve typed scattering resolve',
  {skip:!existsSync(validator)},()=>{
    const base=h.manifest.buildDirectTransportWGSL(ray,{...params,proPrimarySkyMiss:true,pruneStageFunctions:true});
    const graph=h.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(base);
    for(const [name,source]of Object.entries(graph.files))validate(source,name);
    const source=graph.files['direct-sky-sun-prepare.wgsl'];
    const prefix=selector.functionRange(source,'directSkyPrepareScatter').text;
    assert.doesNotMatch(prefix,/return AtmosphereTransport|return vec4f/);
  });

test('point continuation retains typed source and its unchanged resource protocol',
  {skip:!existsSync(validator)},()=>{
    const canonical=h.manifest.buildRayPassWGSL(ray,'indirect',params);
    const graph=buildIndirectSkyContinuation({canonical,selector,bodyRadius:6371000,
      sceneLayout:{entries:contracts.sceneLayout},indirectLayout:{entries:contracts.layouts.indirect},
      fieldLayout:{entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
        {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}});
    for(const stage of graph.stages)validate(stage.code,stage.id);
    const resolve=graph.stages.find(s=>s.id==='resolve').code;
    assert.match(resolve,/indirectSkyIntegral\([^;]+\).scatter/);
    assert.equal(graph.manifest.state.pixelStride,48);assert.equal(graph.manifest.state.laneStride,96);
  });

test('secondary origin transformations retain typed point-core agreement for dry and wet graphs',
  {skip:!existsSync(validator)},()=>{
    for(const primaryWater of [false,true]) {
      const graph=h.manifest.buildGlassTransportWGSL(ray,{...params,primaryWater});
      const result=applySecondaryTransportOrigins(graph,selector);
      for(const [name,source]of Object.entries(result.files))validate(source,name+'/'+primaryWater);
    }
  });

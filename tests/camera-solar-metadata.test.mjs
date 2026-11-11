import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {CAMERA_SOLAR_VERSION,buildCameraSolarConsumer,buildCameraSolarProducer} from '../shaders/webgpu/camera-solar-metadata.mjs';

const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const provider=h.manifest.createRuntimeRaySourceProvider(h.ray);
const params={maxSpheres:32,globalRelief:true,worldGeometry:true,primaryWater:false,primarySkyDeferred:false,proPrimarySkyMiss:true};
const graph=h.manifest.buildDirectTransportWGSL(provider,params);
const base=graph.files['direct-prepare.wgsl'];
const deferred=h.manifest.buildDirectTransportWGSL(provider,{...params,primarySkyDeferred:true}).files['direct-prepare.wgsl'];
const internal=selector.functionRange(provider.createRaySkyWGSL(),'getSkyColorInternal').text;
// Scene entries include the optional consumer uniform, but base is the ORIGINAL
// graph module, not consumer-transformed. Unused scene resources must be pruned.
const entries=[0,1,16,17,18,20].map(binding=>({binding,visibility:4,
  buffer:{type:binding===0||binding===20?'uniform':'read-only-storage'}}));
const anchor='let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);';
const frame=source=>source.match(/struct FrameUniforms\s*\{[\s\S]*?\};/)[0];

test('actual DIRECT_PREPARE consumer changes only its camera anchor, not FrameUniforms',()=>{
  assert.match(base,/fn directMain\(/);assert.equal(base,graph.files['direct-prepare.wgsl']);
  assert.equal(base.split(anchor).length-1,1);
  const consumer=buildCameraSolarConsumer(base,selector);
  assert.equal(frame(consumer),frame(base));
  assert.equal((consumer.match(/@group\(0\) @binding\(20\)/g)??[]).length,1);
  assert.equal((consumer.match(/cameraSolarMetadata.w == 1.0/g)??[]).length,1);
  assert.equal((consumer.match(/sunViewOd = cameraSolarMetadata.x/g)??[]).length,1);
  assert.equal((consumer.match(/sunViewOd = opticalDepthToSun\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun\);/g)??[]).length,1);
  for(const name of ['opticalDepthToSun','integrateAtmosphereSegment','directMain'])
    assert.equal(selector.functionRange(consumer,name).text,selector.functionRange(base,name).text,name+' remains exact');
  const replacement=`var sunViewOd: f32;
    if (cameraSolarMetadata.w == 1.0) {
      sunViewOd = cameraSolarMetadata.x;
    } else {
      sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);
    }`;
  assert.equal(consumer.replaceAll(replacement,anchor).replace('\n@group(0) @binding(20) var<uniform> cameraSolarMetadata: vec4f;\n',''),base);
});
test('consumer no-op without camera functions, with canonical fallback for any unready flag',()=>{
  const plain='fn unrelated(pos: vec3f) -> f32 { return opticalDepthToSun(pos, vec3f(1.0), 2.0, 3.0); }';
  assert.equal(buildCameraSolarConsumer(plain,selector),plain);
  assert.equal(buildCameraSolarConsumer('// '+anchor,selector),'// '+anchor);
  assert.match(deferred,/fn directMain\(/);assert.doesNotMatch(deferred,/fn getSkyColorInternal|fn getPrimarySkyColorFromProMiss/);
  assert.equal(buildCameraSolarConsumer(deferred,selector),deferred);
  assert.throws(()=>buildCameraSolarProducer(deferred,selector,entries),/requires canonical/);
  const one=h.ray.createRaySkyWGSL();assert.equal((buildCameraSolarConsumer(one,selector).match(/cameraSolarMetadata.w == 1.0/g)??[]).length,1);
  for(const w of [0,-1,2,NaN,Infinity])assert.notEqual(w,1);
  assert.equal(CAMERA_SOLAR_VERSION,2);
  for(const source of [internal+'\n'+base,base+'\n'+internal]) {
    const both=buildCameraSolarConsumer(source,selector);
    assert.equal((both.match(/cameraSolarMetadata.w == 1.0/g)??[]).length,2);
    assert.doesNotThrow(()=>selector.functionRange(both,'getPrimarySkyColorFromProMiss'));
    assert.doesNotThrow(()=>selector.functionRange(both,'getSkyColorInternal'));
  }
});
test('producer uses exact camera source math and prunes all but scene0/16/18 plus16B output',()=>{
  const original=structuredClone(entries),producer=buildCameraSolarProducer(base,selector,entries);
  assert.deepEqual(entries,original);assert.equal(producer.entryPoint,'cameraSolarMetadataMain');
  assert.equal(frame(producer.code),frame(base));
  assert.deepEqual(producer.bindGroups.map(group=>group.entries.map(entry=>entry.binding)),[[0,16,18],[],[],[0]]);
  assert.deepEqual(producer.bindGroups[0].entries.map(e=>e.buffer.type),['uniform','read-only-storage','read-only-storage']);
  assert.deepEqual(producer.bindGroups[3].entries,[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:16}}]);
  const entry=selector.functionRange(producer.code,producer.entryPoint).text;
  for(const line of ['let sunDir = normalize(u.sunDirIntensity.xyz);','let localUp = normalize(uCamPos() - uBodyCenter());',
    'let atmosphereThicknessForGlow = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);',
    'let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;',
    'let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;',anchor])assert.ok(entry.includes(line));
  assert.match(producer.code,/struct CameraSolarState\s*\{\s*od: f32,\s*demand: atomic<u32>,\s*padding: f32,\s*valid: f32,\s*\}/);
  assert.match(entry,/cameraSolarMetadataOutput.od = sunViewOd;/);
  assert.match(entry,/atomicStore\(&cameraSolarMetadataOutput.demand, 0u\);/);
  assert.match(entry,/cameraSolarMetadataOutput.valid = 1.0;/);
  const queryAt=entry.indexOf(anchor),empty=entry.slice(0,queryAt);
  assert.match(empty,/if \(atomicLoad\(&cameraSolarMetadataOutput.demand\) == 0u\)/);
  assert.match(empty,/cameraSolarMetadataOutput.od = 0.0;/);assert.match(empty,/cameraSolarMetadataOutput.valid = 2.0;/);
  assert.match(empty,/return;/);assert.doesNotMatch(empty,/opticalDepthToSun\(/);
  assert.ok(entry.indexOf('atomicStore(&cameraSolarMetadataOutput.demand, 0u);')>queryAt);
  assert.equal((entry.match(/opticalDepthToSun\(/g)??[]).length,1);
  assert.doesNotMatch(producer.code,/\bcameraSolarMetadata\b|@binding\(20\)|fn getSkyColorInternal|fn getPrimarySkyColorFromProMiss/);
  for(const name of ['opticalDepthToSun','intersectGravityBody','globalReliefField'])assert.equal(
    selector.functionRange(producer.code,name).text,selector.functionRange(base,name).text);
});
test('demand uses only current eye UBO/hit0/metadata, primary-miss predicate and one global atomic per sky tile',()=>{
  const {demand}=buildCameraSolarProducer(base,selector,entries);
  assert.equal(demand.entryPoint,'cameraSolarDemandMain');assert.equal(frame(demand.code),frame(base));
  assert.deepEqual(demand.bindGroups.map(group=>group.entries.map(e=>e.binding)),[[0],[0],[],[0]]);
  assert.deepEqual(demand.bindGroups[0].entries.map(e=>e.buffer.type),['uniform']);
  assert.deepEqual(demand.bindGroups[1].entries,[{binding:0,visibility:4,storageTexture:{access:'read-only',format:'rgba32float',viewDimension:'2d'}}]);
  assert.deepEqual(demand.bindGroups[3].entries,[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:16}}]);
  const main=selector.functionRange(demand.code,demand.entryPoint).text;
  assert.match(demand.code,/@workgroup_size\(8, 8, 1\)/);
  assert.match(main,/let pixel = proPixelCoord\(gid\);/);
  assert.match(main,/all\(vec2u\(pixel\) < dims\)/);
  assert.match(main,/textureLoad\(gbufHit0, pixel\).w < 0.0/);
  assert.equal((main.match(/atomicOr\(&cameraSolarMetadataOutput.demand, 1u\)/g)??[]).length,1);
  assert.match(main,/if \(lane == 0u && atomicLoad\(&cameraSolarDemandTile\) != 0u\)/);
  assert.equal((main.match(/workgroupBarrier\(\)/g)??[]).length,2);
  assert.doesNotMatch(main,/\breturn\b|opticalDepthToSun|sunViewOd/,'All partial-tile lanes participate in both barriers');
  for(const name of ['proPixelCoord','uResolution','uEyeOffsetX'])assert.equal(
    selector.functionRange(demand.code,name).text,selector.functionRange(base,name).text);
  const pixel=selector.functionRange(demand.code,'proPixelCoord').text;
  assert.match(pixel,/uResolution\(\).x/);assert.match(pixel,/uResolution\(\).y/);assert.match(pixel,/uEyeOffsetX\(\)/);assert.match(pixel,/return vec2i\(-1, -1\)/);
  assert.doesNotMatch(demand.code,/fn opticalDepthToSun|@binding\(16\)|@binding\(18\)|@binding\(20\)/);
});
test('both builders fail namespace/binding collisions, transformed input and changed camera anchors',()=>{
  const consumer=buildCameraSolarConsumer(base,selector);
  const camera=selector.functionRange(base,'getPrimarySkyColorFromProMiss');
  const drifted=base.slice(0,camera.start)+camera.text.replace('let sunDir = normalize(u.sunDirIntensity.xyz);','let sunDir = u.sunDirIntensity.xyz;')+base.slice(camera.end);
  for(const source of [consumer,base+'\nvar<private> cameraSolarMetadataOutput: vec4f;',
    base+'\n@group ( 0 ) @binding ( 20 ) var<uniform> other: vec4f;',
    base+'\n@binding(20) @group(0) var<uniform> other: vec4f;',
    base+'\n@binding(0x14u) @group(0u) var<uniform> other: vec4f;',
    base.replace(anchor,anchor.replace('SURFACE_RAY_BIAS','0.01')),
    drifted]) {
    assert.throws(()=>buildCameraSolarConsumer(source,selector));
    assert.throws(()=>buildCameraSolarProducer(source,selector,entries));
  }
  assert.throws(()=>buildCameraSolarConsumer('fn another() { '+anchor+' }',selector),/location/);
  assert.throws(()=>buildCameraSolarProducer('fn unrelated() {}',selector,entries),/requires canonical/);
});
test('producer rejects missing dependencies/layouts and existing group3; selector/input types are strict',()=>{
  for(const binding of [0,16,18])assert.throws(()=>buildCameraSolarProducer(base,selector,entries.filter(e=>e.binding!==binding)),/Missing/);
  const optical=selector.functionRange(base,'opticalDepthToSun');
  const missing=base.slice(0,optical.start)+base.slice(optical.end);
  assert.throws(()=>buildCameraSolarProducer(missing,selector,entries));
  const root=selector.functionRange(base,'intersectGravityBody');
  assert.throws(()=>buildCameraSolarProducer(base.slice(0,root.start)+base.slice(root.end),selector,entries),/dependency/);
  assert.throws(()=>buildCameraSolarProducer(base,selector,[...entries,entries[0]]),/duplicate/);
  assert.throws(()=>buildCameraSolarProducer(base+'\n@group(3) @binding(0) var<storage,read_write> other: vec4f;',selector,entries),/collision/);
  for(const source of [null,0,{}])assert.throws(()=>buildCameraSolarConsumer(source,selector));
  assert.throws(()=>buildCameraSolarConsumer(base,{}));
  assert.throws(()=>buildCameraSolarProducer(base,selector,null));
});
test('consumer, demand and pruned producer pass optional Naga validation, not GPU execution',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
  const consumer=buildCameraSolarConsumer(base,selector),producer=buildCameraSolarProducer(base,selector,entries);
  for(const code of [consumer,producer.demand.code,producer.code]) {
    const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,result.stderr||result.stdout||String(result.error));
  }
});

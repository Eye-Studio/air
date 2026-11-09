import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {buildBodyQueryStage} from '../shaders/webgpu/body-query-stage.mjs';
import {createAdmittedSkyFieldConsumerWGSL} from '../shaders/webgpu/admitted-sky-field.mjs';

const h = await loadRayTransport('glass');
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
const selector = h.window.EngineWgslModuleSelector;
const params = {maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false};
const canonical = h.manifest.buildRayPassWGSL(h.ray,'indirect',params);
const options = {canonical,selector,bodyRadius:6371000,
  sceneLayout:{entries:contracts.sceneLayout},indirectLayout:{entries:contracts.layouts.indirect},
  fieldLayout:{entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
    {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}};
const graph = buildIndirectSkyContinuation(options);
const stage = id => graph.stages.find(s=>s.id===id);
const fn = (source,name) => selector.functionRange(source,name).text;

test('ten stages retain identical canonical root source and actual resource budgets',t=>{
  assert.deepEqual(graph.manifest.order,['classify','traceLane','hitGather','hitRoot','hitResolve','viewGather','viewRoot','volumeGather','sunRoot','resolve']);
  const root = buildBodyQueryStage(canonical,selector,[options.sceneLayout,{entries:[]},{entries:[]}],{readiness:true});
  for (const id of ['hitRoot','viewRoot','sunRoot']) {
    assert.equal(stage(id).code,root.code);
    assert.deepEqual(stage(id).bindGroups,root.bindGroups);
  }
  for (const s of graph.stages) {
    assert.ok(s.storageBuffers<=8,s.id); assert.ok(s.storageTextures<=6,s.id);
    assert.equal(Object.keys(s.resources).length,s.bindGroups.reduce((n,g)=>n+g.entries.length,0));
    assert.ok(Object.values(s.resources).every(Boolean));
  }
  assert.equal(stage('classify').storageTextures,5);
  assert.equal(stage('classify').bindGroups[3].entries.length,1);
  assert.equal(stage('classify').resources['3:4'],'state');
  assert.equal(stage('classify').storageBuffers,1);
  assert.deepEqual(stage('classify').bindGroups[2].entries.map(e=>e.binding),[8]);
  assert.equal(stage('traceLane').storageBuffers,8);
  assert.equal(stage('traceLane').storageTextures,0);
  assert.equal(stage('traceLane').bindGroups[3].entries[0].buffer.type,'storage');
  assert.equal(stage('resolve').storageTextures,1);
  t.diagnostic(graph.stages.map(s=>`${s.id}: ${s.storageBuffers} storage buffers, ${s.storageTextures} storage textures`).join('; '));
  assert.deepEqual(buildIndirectSkyContinuation(options),graph);
});

test('fixed merged ABI, tile bounds, tags, readiness, dispatch and immutable ownership are explicit',()=>{
  const m=graph.manifest;
  assert.equal(m.maxPixels,4096); assert.equal(m.maxLanes,16384);
  assert.equal(m.state.pixelStride,48); assert.equal(m.state.laneStride,96);
  assert.equal(m.state.laneOffset,196608); assert.equal(m.state.bytes,1769472);
  assert.equal(m.state.laneFields.hitNormalT,64); assert.equal(m.state.laneFields.hitColorEmission,80);
  assert.equal(m.tile.bytes,32); assert.equal(m.tile.origin,'view-local pixels');
  assert.equal(m.queries.maxSun,196608); assert.equal(m.queries.stride,32);
  assert.equal(m.queries.distinctBuffers.length,12);
  assert.equal(m.queries.maxHit,32768);
  assert.match(m.queries.readiness,/NOT completion/);
  assert.deepEqual(m.dependencies.resolve,['classify','traceLane','hitResolve','viewRoot','sunRoot']);
  assert.deepEqual(m.dependencies.traceLane,['classify']);
  assert.deepEqual(m.dependencies.viewGather,['traceLane','hitResolve']);
  assert.equal(m.dispatch.traceLane,'ceil(4*pixels/64)');
  assert.deepEqual(m.state.laneStates,{pendingTrace:[0,0],exactFallback:[1,0],deferredHit:[2,0],completed:[0,1]});
  assert.match(stage('classify').code,/4096u \/ indirectSkyTile.size.x/);
  assert.match(stage('classify').code,/proPixelCoord\(vec3u\(indirectSkyTile.origin/);
  assert.ok(m.hostRequirements.some(v=>v.includes('NaN-poison')));
  assert.ok(m.hostRequirements.some(v=>v.includes('Queue-fence')));
});

test('classify preserves samples/tick/gates/weights; traceLane defers nonemissive lighting',()=>{
  const c=stage('classify').code;
  const original=fn(canonical,'pathIndirect'), changed=fn(c,'indirectSkyClassifyPath');
  for (const line of original.split('\n').filter(l=>/let (pos|n |diffuseSurface|basis|pixel|sampleDir|sampleRo)|tick|for \(var i/.test(l)))
    assert.ok(changed.includes(line),line);
  assert.equal(fn(c,'pathCosineSample'),fn(canonical,'pathCosineSample'));
  for (const line of fn(canonical,'indirectMain').split('\n').filter(l=>l.includes('if (')))
    assert.ok(fn(c,'indirectSkyClassifyMain').includes(line),line);
  assert.doesNotMatch(c,/\bfn\s+(?:pathIndirect|getDiffuseSkyColorAtExact|integrateAtmosphereSegmentAt)\s*\(/);
  assert.doesNotMatch(c,/\b(?:traceScene\w*|intersectGravityBody\w*|indirectSkyLookup|indirectSkyHitRadiance|opticalDepthToSun|sunAtmosphereColor)\s*\(/);
  assert.doesNotMatch(c,/diffuseSkyFieldTexture|diffuseSkyFieldDomain/);
  const t=fn(stage('traceLane').code,'indirectSkyTraceLaneMain');
  assert.equal((t.match(/traceScene\(/g)||[]).length,1);
  assert.doesNotMatch(t,/\bfor\s*\(/);
  assert.match(t,/let h = traceScene\(record.origin.xyz, record.direction.xyz\)/);
  assert.match(t,/p.metadata.y != 1u \|\| p.metadata.z != 1u/);
  assert.ok(t.indexOf('p.metadata.y != 1u')<t.indexOf('traceScene('));
  assert.doesNotMatch(stage('traceLane').code,/\bfn\s+(?:pathIndirect|pathCosineSample|integrateAtmosphereSegmentAt|getDiffuseSkyColorAtExact)\s*\(/);
  assert.doesNotMatch(stage('traceLane').code,/\b(?:indirectSunVisibility|indirectSkyHitRadiance|sunAtmosphereColor|opticalDepthToSun)\s*\(/);
  assert.match(t,/if \(h.emission > 0.001\) \{ value = vec4f\(h.color \* h.emission,1.0\); \}/);
  assert.match(t,/needsSky = 2u; complete = 0u/);
  assert.match(t,/hitNormalT = vec4f\(h.normal,h.t\)/);
  assert.match(t,/hitColorEmission = vec4f\(h.color,h.emission\)/);
  assert.match(stage('resolve').code,/color = color \+ p.diffuse.rgb \* indirect \* 0.25/);
  assert.match(stage('resolve').code,/textureStore\(fxTemp,pixel,vec4f\(color,p.staged.a\)\)/);
});

test('lookup derives every admitted guard; rejected domains signal continuation, not completed black',()=>{
  const admitted=createAdmittedSkyFieldConsumerWGSL({canonical,...selector,bodyRadius:options.bodyRadius});
  const old=fn(admitted,'getDiffuseSkyColorAt'), lookup=fn(stage('traceLane').code,'indirectSkyLookup');
  for (const line of old.split('\n').filter(l=>/if \(|\|\||let admitted/.test(l))) assert.ok(lookup.includes(line),line);
  assert.doesNotMatch(lookup,/getDiffuseSkyColorAtExact/);
  assert.match(lookup,/return vec4f\(0.0\)/);
  assert.match(lookup,/diffuseSkyPhaseCoefficient\(rd\), 1.0\)/);
  assert.match(stage('traceLane').code,/if \(value.w == 0.0\) \{ needsSky = 1u; complete = 0u;/);
});

test('deferred hit helpers preserve exact canonical lighting with only named calls/root reads changed',()=>{
  const c=stage('hitResolve').code;
  const hit=fn(canonical,'secondaryBounceRadiance')
    .replace('fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit)',
      'fn indirectSkyHitRadiance(ro: vec3f, rd: vec3f, h: Hit, lane:u32)')
    .replace('  if (h.t < 0.0) {\n    return getDiffuseSkyColorAt(ro, rd);\n  }\n','')
    .replace('indirectSunVisibility(pos, h.normal, sunDir)','indirectSkyHitVisibility(pos, h.normal, sunDir, lane)')
    .replace('sunAtmosphereColor(pos)','indirectSkyHitAtmosphereColor(pos, lane)');
  assert.equal(fn(c,'indirectSkyHitRadiance'),hit);
  assert.equal(fn(c,'indirectSkyHitVisibility'),fn(canonical,'indirectSunVisibility')
    .replace('fn indirectSunVisibility(pos: vec3f, normal: vec3f, sunDir: vec3f)',
      'fn indirectSkyHitVisibility(pos: vec3f, normal: vec3f, sunDir: vec3f, lane:u32)')
    .replace('intersectGravityBody(ro, sunDir)','indirectSkyHitResults[lane * 2u]'));
  assert.equal(fn(c,'indirectSkyHitOpticalDepth'),fn(canonical,'opticalDepthToSun')
    .replace('fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32)',
      'fn indirectSkyHitOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, lane:u32)')
    .replace('intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)','indirectSkyHitResults[lane * 2u + 1u]'));
  assert.equal(fn(c,'indirectSkyHitAtmosphereColor'),fn(canonical,'sunAtmosphereColor')
    .replace('fn sunAtmosphereColor(pos: vec3f)','fn indirectSkyHitAtmosphereColor(pos: vec3f, lane:u32)')
    .replace('opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight)',
      'indirectSkyHitOpticalDepth(pos, sunDir, atmosphereRadius, scaleHeight, lane)'));
  assert.equal(fn(c,'characterShadowBlocked'),fn(canonical,'characterShadowBlocked'));
  assert.equal(fn(c,'intersectBox'),fn(canonical,'intersectBox'));
  assert.doesNotMatch(c,/\bintersectGravityBody\s*\(/);
});

test('hit pair origins, lit gate, incomplete/deferred ownership and bounds protect publication',()=>{
  const gather=fn(stage('hitGather').code,'indirectSkyHitGatherMain');
  const resolve=fn(stage('hitResolve').code,'indirectSkyHitResolveMain');
  const gate='if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001)';
  for (const source of [gather,resolve]) {
    assert.ok(source.includes(gate));
    assert.match(source,/record.metadata.y != 2u \|\| record.metadata.z != 0u/);
    assert.match(source,/h.t = record.hitNormalT.w; h.normal = record.hitNormalT.xyz/);
    assert.match(source,/h.color = record.hitColorEmission.xyz; h.emission = record.hitColorEmission.w/);
  }
  assert.match(gather,/let ro = pos \+ normal \* 0.045 \+ sunDir \* 0.02/);
  assert.match(gather,/let up = normalize\(pos - uBodyCenter\(\)\)/);
  assert.match(gather,/let opticalOrigin = pos \+ up \* SURFACE_RAY_BIAS/);
  assert.ok(gather.indexOf(gate)<gather.indexOf('bodyQueryAdmission.tag != indirectSkyTile.tag'));
  assert.ok(resolve.indexOf(gate)<resolve.indexOf('indirectSkyHitAdmission.tag != indirectSkyTile.tag'));
  assert.ok(resolve.indexOf('lane >= arrayLength(&indirectSkyHitResults) / 2u')<resolve.indexOf('indirectSkyHitResults[slot]'));
  assert.match(resolve,/indirectSkyHitReady\[slot\] != indirectSkyTile.tag/);
  assert.match(resolve,/abs\(indirectSkyHitResults\[slot\]\) <= 3.402823466e38/);
  assert.ok(resolve.indexOf('indirectSkyHitReady[slot]')<resolve.indexOf('let value = vec4f(indirectSkyHitRadiance'));
  assert.match(resolve,/metadata = vec4u\(indirectSkyTile.tag,0u,1u,0u\)/);
  assert.match(stage('resolve').code,/record.metadata.y > 1u/);
  assert.equal(stage('hitResolve').resources['2:9'],'hitResults');
  assert.equal(stage('hitResolve').resources['2:10'],'hitReady');
  assert.equal(stage('hitResolve').resources['2:11'],'hitAdmission');
  assert.deepEqual(graph.manifest.rootPipelineReuse,['hitRoot','viewRoot','sunRoot']);
});

test('resolve uses NON-phase-factored canonical integral and optical depth with only recorded roots',()=>{
  const expected=fn(canonical,'integrateAtmosphereSegmentAt')
    .replace('fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)',
      'fn indirectSkyIntegral(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool, lane:u32)')
    .replace('intersectGravityBody(origin + localUp * SURFACE_RAY_BIAS, rd)','indirectSkyViewResults[lane]')
    .replace('opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
      'indirectSkyOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight, indirectSkySunResults[lane * 12u + u32(i)])');
  assert.equal(fn(stage('resolve').code,'indirectSkyIntegral'),expected);
  const optical=fn(canonical,'opticalDepthToSun')
    .replace('fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32)',
      'fn indirectSkyOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, blocked:f32)')
    .replace('  let up = normalize(pos - uBodyCenter());\n','')
    .replace('  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n','');
  assert.equal(fn(stage('resolve').code,'indirectSkyOpticalDepth'),optical);
  for (const name of ['atmosphereDensity','heightAboveGravityBody','intersectGravityBodyShellRange'])
    assert.equal(fn(stage('resolve').code,name),fn(canonical,name));
  for (const id of ['viewGather','volumeGather','resolve']) assert.doesNotMatch(stage(id).code,/\bintersectGravityBody\s*\(/);
  assert.doesNotMatch(stage('volumeGather').code,/\bfn\s+indirectSkyIntegral/);
  assert.match(stage('resolve').code,/let scatterCoeff = betaR \* phaseR \+ betaM \* phaseM/);
});

test('bounds precede runtime-array loads; stale and incomplete data cannot publish',()=>{
  const r=fn(stage('resolve').code,'indirectSkyResolveMain');
  assert.ok(r.indexOf('lane >= arrayLength(&indirectSkyViewResults)')<r.indexOf('indirectSkyViewResults[lane]'));
  assert.ok(r.indexOf('lane >= arrayLength(&indirectSkySunResults) / 12u')<r.indexOf('indirectSkySunResults[slot]'));
  for (const token of ['p.metadata.x != indirectSkyTile.tag','p.metadata.z != 1u','record.metadata.x != indirectSkyTile.tag',
    'indirectSkyViewReady[lane] != indirectSkyTile.tag','indirectSkySunReady[slot] != indirectSkyTile.tag',
    'indirectSkyFinite(record.radiance)','if (p.metadata.y == 1u)']) assert.ok(r.includes(token),token);
  assert.equal((r.match(/textureStore\(/g)||[]).length,1);
  for (const id of ['viewGather','volumeGather']) assert.match(stage(id).code,/bodyQueryAdmission.tag != indirectSkyTile.tag/);
});

test('pending trace state is distinct from completed black and cannot generate roots or publish',()=>{
  const c=fn(stage('classify').code,'indirectSkyClassifyPath');
  assert.match(c,/vec4u\(indirectSkyTile.tag,0u,0u,0u\)/);
  const t=fn(stage('traceLane').code,'indirectSkyTraceLaneMain');
  assert.match(t,/record.metadata.y != 0u \|\| record.metadata.z != 0u/);
  assert.match(t,/if \(!indirectSkyFinite\(value\)\) \{ return; \}/);
  assert.match(t,/lanes\[lane\].radiance = value/);
  assert.match(t,/lanes\[lane\].metadata = vec4u\(indirectSkyTile.tag,needsSky,complete,0u\)/);
  assert.ok(t.indexOf('lane >= indirectSkyTile.size.x * indirectSkyTile.size.y * 4u')
    <t.indexOf('indirectSkyState.pixels[lane / 4u]'));
  for (const id of ['viewGather','volumeGather']) assert.match(stage(id).code,
    /record.metadata.y != 1u \|\| record.metadata.z != 0u/);
  assert.match(stage('resolve').code,
    /else if \(record.metadata.y != 0u \|\| record.metadata.z != 1u \|\| !indirectSkyFinite\(record.radiance\)\) \{ return; \}/);
});

test('rejects unsupported energy/origin source forms and namespace/layout drift',()=>{
  for (const overrides of [{physicalIndirect:false},{pointDiffuseSky:false}])
    assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:h.manifest.buildRayPassWGSL(h.ray,'indirect',{...params,...overrides})}));
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical+'\n// ok\nvar<private> indirectSkyCollision:u32;'}),/collision/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical.replace('  return direct;','  return direct * 2.0;')}),/Physical/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,sceneLayout:null}),/descriptors/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,bodyRadius:NaN}),/radius/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical.replace(
    'for (var i = 0; i < 4; i = i + 1) {\n    let sampleDir',
    'for (var i = 0; i < 8; i = i + 1) {\n    let sampleDir')}),/source drift/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical.replaceAll(
    'let stepLen = path / 12.0;','let stepLen = path / 16.0;')}),/source drift/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical.replace(
    '  return direct;','  return direct * h.roughness;')}),/Physical|Hit fields/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical.replace(
    'let direct = h.color * sunColor * sunDiff * sunVisible',
    'let direct = h.color * h.roughness * sunColor * sunDiff * sunVisible')}),/Hit fields/);
  assert.throws(()=>buildIndirectSkyContinuation({...options,canonical:canonical.replaceAll(
    'if (h.emission > 0.001)','if (h.emission > 0.01)')}),/source drift/);
});

const validator=new URL('../native/target/debug/wgsl-validate.exe',import.meta.url);
test('existing Naga binary validates all ten modules (not GPU validation)',{skip:!existsSync(validator)},()=>{
  for (const s of graph.stages) {
    const result=spawnSync(fileURLToPath(validator),{input:s.code,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
    assert.equal(result.status,0,`${s.id}: ${result.error ?? result.stderr}`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildIndirectSkyReference} from '../shaders/webgpu/indirect-sky-reference.mjs';
import {buildDiagnosticPointSkyRayGraph} from '../shaders/webgpu/point-sky-ray-query-graph.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {createPhaseFactoredSkyConsumerWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';

const h = await loadRayTransport('glass');
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
const sceneLayout = {entries:contracts.sceneLayout};
const selector = h.window.EngineWgslModuleSelector;
const params = {maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false};
const canonical = h.manifest.buildRayPassWGSL(h.ray,'indirect',params);
const options = {canonical,selector,sceneLayout};
const original = buildDiagnosticPointSkyRayGraph(options);
const graph = buildIndirectSkyReference(options);
const inspect = graph.stages.at(-1);
const fn = (code,name)=>selector.functionRange(code,name).text;
const main = fn(inspect.code,inspect.entryPoint);

test('original five diagnostic modules and layouts remain byte-identical, only IDs/roles change',()=>{
  assert.equal(graph.stages.length,6);
  for (const [i,before] of original.stages.entries()) {
    const after = graph.stages[i];
    assert.equal(after.id,'skyRef-'+before.id);
    assert.equal(after.code,before.code);
    assert.equal(after.entryPoint,before.entryPoint);
    assert.deepEqual(after.bindGroups,before.bindGroups);
    for (const [key,role] of Object.entries(before.resources))
      assert.equal(after.resources[key],key.startsWith('0:')?'scene:'+key.slice(2):'skyRef-'+role);
  }
  assert.deepEqual(buildDiagnosticPointSkyRayGraph(options),original);
  const full = buildIndirectSkyContinuation({...options,bodyRadius:6371000,
    indirectLayout:{entries:contracts.layouts.indirect},fieldLayout:{entries:[
      {binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
      {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}},
    ]}});
  for (const id of ['skyRef-firstRoot','skyRef-volumeRoot']) {
    const root = graph.stages.find(s=>s.id===id), fullRoot=full.stages.find(s=>s.id==='hitRoot');
    assert.equal(root.code,fullRoot.code);
    assert.deepEqual(root.bindGroups,fullRoot.bindGroups);
    assert.equal(fn(root.code,'intersectGravityBody'),fn(canonical,'intersectGravityBody'));
  }
});

test('inspection phase helper is exact existing consumer source, not a physics clone',()=>{
  const consumer=createPhaseFactoredSkyConsumerWGSL({canonical,...selector});
  assert.equal(fn(inspect.code,'diffuseSkyPhaseCoefficient'),fn(consumer,'diffuseSkyPhaseCoefficient'));
  assert.equal(fn(inspect.code,'pointSkyFinite'),fn(original.stages[0].code,'pointSkyFinite'));
  assert.match(main,/let radiance = value.rgb \* diffuseSkyPhaseCoefficient\(rd\);/);
  assert.match(main,/indirectSkyReferenceRadiance\[node\] = vec4f\(radiance,1.0\);/);
  assert.doesNotMatch(inspect.code,/\b(?:intersectGravityBody|traceScene\w*|integrate\w*Atmosphere\w*|diffuseSkyFieldSample)\s*\(/);
  const integral = fn(canonical,'integrateAtmosphereSegmentAt');
  const block=integral.slice(integral.indexOf('  let betaR = '),integral.indexOf('\n  let stepLen = '));
  assert.ok(fn(inspect.code,'diffuseSkyPhaseCoefficient').includes(block));
});

test('inspection binding ABI and actual stage resources/budgets match every descriptor',()=>{
  assert.equal(inspect.id,'skyRef-inspect');
  assert.deepEqual(inspect.bindGroups[1].entries,[
    {binding:10,visibility:4,buffer:{type:'read-only-storage',minBindingSize:128}},
    {binding:11,visibility:4,buffer:{type:'storage',minBindingSize:64}},
    {binding:12,visibility:4,texture:{sampleType:'unfilterable-float',viewDimension:'2d'}},
  ]);
  assert.equal(inspect.resources['1:10'],'skyRef-diagnosticRays');
  assert.equal(inspect.resources['1:11'],'skyRef-radiance');
  assert.equal(inspect.resources['1:12'],'skyRef-output');
  assert.deepEqual(inspect.bindGroups[2].entries,[]);
  assert.deepEqual(inspect.bindGroups[3].entries,[]);
  for (const s of graph.stages) {
    const bindings=s.bindGroups.flatMap((g,i)=>g.entries.map(e=>`${i}:${e.binding}`));
    assert.deepEqual(Object.keys(s.resources).sort(),bindings.sort());
    assert.equal(s.storageBuffers,s.bindGroups.flatMap(g=>g.entries).filter(e=>e.buffer && e.buffer.type!=='uniform').length);
    assert.ok(s.storageBuffers<=8,s.id);
    assert.ok(s.storageTextures<=6,s.id);
    assert.deepEqual(graph.manifest.stageBindings[s.id].map(e=>`${e.group}:${e.binding}`).sort(),bindings);
    for (const role of Object.values(s.resources)) assert.ok(graph.manifest.resources[role],role);
  }
  assert.equal(inspect.storageBuffers,2);
  assert.equal(inspect.storageTextures,0);
});

test('manifest fixes four immutable rays, config64, 2x2 table and standard query protocol',()=>{
  const m=graph.manifest,r=m.resources;
  assert.deepEqual(m.size,[2,2]);assert.equal(m.lanes,4);assert.equal(m.maxNodes,4);
  assert.equal(r['skyRef-config'].bytes,64);
  assert.equal(r['skyRef-config'].immutable,true);
  assert.deepEqual(r['skyRef-config'].fields,{origin:0,east:16,up:32,north:48});
  assert.equal(r['skyRef-diagnosticRays'].bytes,128);
  assert.equal(r['skyRef-diagnosticRays'].stride,32);
  assert.equal(r['skyRef-diagnosticRays'].immutable,true);
  assert.equal(r['skyRef-diagnosticRays'].originOffset,0);
  assert.equal(r['skyRef-diagnosticRays'].directionOffset,16);
  assert.equal(r['skyRef-radiance'].bytes,64);assert.equal(r['skyRef-radiance'].stride,16);
  assert.equal(r['skyRef-output'].format,'rgba32float');assert.deepEqual(r['skyRef-output'].size,[2,2]);
  assert.deepEqual(m.queries,{stride:32,originOffset:0,directionOffset:16,resultStride:4,readyStride:4,
    admissionBytes:16,firstCount:4,volumeCount:48,viewport:[2,2]});
  for (const name of ['first','volume']) {
    assert.equal(r[`skyRef-${name}Queries`].stride,32);
    assert.equal(r[`skyRef-${name}Results`].stride,4);
    assert.equal(r[`skyRef-${name}Ready`].stride,4);
    assert.equal(r[`skyRef-${name}Admission`].bytes,16);
  }
  assert.deepEqual(m.order,graph.stages.map(s=>s.id));
  for (const [id,deps]of Object.entries(original.manifest.dependencies))
    assert.deepEqual(m.dependencies['skyRef-'+id],deps.map(d=>'skyRef-'+d));
  assert.deepEqual(m.dependencies['skyRef-inspect'],['skyRef-resolve']);
  assert.deepEqual(m.rootPipelineReuse,['skyRef-firstRoot','skyRef-volumeRoot']);
  assert.ok(Object.values(m.dispatchWorkgroups).every(v=>JSON.stringify(v)==='[1,1,1]'));
  assert.equal(m.productionReuseCompatible,false);assert.equal(m.diagnosticOnly,true);
  assert.match(m.hostRequirements.join('\n'),/INCLUDING alpha/);
  assert.match(m.hostRequirements.join('\n'),/same current G0\/Sun snapshot/);
  assert.deepEqual(buildIndirectSkyReference(options),graph);
});

test('scaled normalization is exact diagnostic wrapper bytes; invalid input cannot reach publication',()=>{
  const before=fn(original.stages[0].code,original.stages[0].entryPoint);
  const start='  if (node >= arrayLength(&inputRays)) { return; }';
  const last='  let rd = normalize(inputDirection / directionScale);';
  const read=before.slice(before.indexOf(start),before.indexOf(last)+last.length);
  assert.ok(main.includes(read));
  for (const guard of ['gid.y != 0u','gid.z != 0u','gid.x >= 4u',
    'node >= arrayLength(&indirectSkyReferenceRadiance)',
    'textureDimensions(indirectSkyReferenceOutput,0) != vec2u(2u,2u)'])
    assert.ok(main.indexOf(guard)>=0 && main.indexOf(guard)<main.indexOf('inputRays[node]'));
  assert.match(main,/textureLoad\(indirectSkyReferenceOutput,vec2i\(i32\(node % 2u\),i32\(node \/ 2u\)\),0\)/);
  assert.match(main,/if \(value.a != 1.0 \|\| !pointSkyFinite\(value.rgb\)\) \{ return; \}/);
  assert.match(main,/if \(!pointSkyFinite\(radiance\)\) \{ return; \}/);
  assert.equal((main.match(/indirectSkyReferenceRadiance\[node\] =/g)||[]).length,1);
  let js=read.replace('arrayLength(&inputRays)','inputRays.length')
    .replaceAll('inputRay.origin.xyz','inputRay.origin.slice(0,3)')
    .replaceAll('inputRay.direction.xyz','inputRay.direction.slice(0,3)')
    .replaceAll('inputDirection.x','inputDirection[0]').replaceAll('inputDirection.y','inputDirection[1]')
    .replaceAll('inputDirection.z','inputDirection[2]')
    .replace('normalize(inputDirection / directionScale)','normalize(inputDirection.map(v=>v/directionScale))');
  const execute=new Function('inputRays','node','pointSkyFinite','max','abs','normalize',js+'\nreturn rd;');
  const ray=d=>({origin:[1,2,3,0],direction:[...d,0]});
  const run=(rays,node=0)=>execute(rays,node,a=>a.every(Number.isFinite),Math.max,Math.abs,
    a=>a.map(v=>v/Math.hypot(...a)));
  assert.equal(run([]),undefined);
  for (const d of [[0,0,0],[NaN,1,0],[1,Infinity,0],[1,0,-Infinity]])assert.equal(run([ray(d)]),undefined);
  const badOrigin=ray([1,0,0]);badOrigin.origin[0]=NaN;assert.equal(run([badOrigin]),undefined);
  for (const d of [[1,0,0],[3e38,3e38,3e38],[1e-40,0,0]]) {
    const result=run([ray(d)]);assert.ok(result.every(Number.isFinite));assert.ok(Math.abs(Math.hypot(...result)-1)<1e-12);
  }
});

test('bad descriptors, collisions and phase/normalization drift reject without touching shared source',()=>{
  for (const bad of [undefined,{}, {...options,selector:{}},{...options,sceneLayout:{}}])
    assert.throws(()=>buildIndirectSkyReference(bad),TypeError);
  assert.throws(()=>buildIndirectSkyReference({...options,canonical:canonical+'\nfn indirectSkyReferenceAlien() {}'}),/collision/);
  const integral=fn(canonical,'integrateAtmosphereSegmentAt');
  assert.throws(()=>buildIndirectSkyReference({...options,canonical:canonical.replace(integral,
    integral.replace('let scatterCoeff = betaR * phaseR + betaM * phaseM;','let scatterCoeff = vec3f(0.0);'))}),/phase factor changed/);
  assert.throws(()=>buildIndirectSkyReference({...options,selector:{...selector,functionRange(source,name){
    const r=selector.functionRange(source,name);
    if(name==='pointSkyFirstGatherMain')return {...r,text:r.text.replace(
      'let rd = normalize(inputDirection / directionScale);','let rd = normalize(inputDirection);')};
    return r;
  }}}),/normalization source drift/);
});

const validator=new URL('../native/target/debug/wgsl-validate.exe',import.meta.url);
test('existing Naga validates all six actual modules and no-relief inspection, not GPU execution',
  {skip:!existsSync(validator)},()=>{
    const noRelief=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...params,globalRelief:false});
    const stages=[...graph.stages,buildIndirectSkyReference({...options,canonical:noRelief}).stages.at(-1)];
    for (const s of stages) {
      const result=spawnSync(fileURLToPath(validator),{input:s.code,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
      assert.equal(result.status,0,`${s.id}: ${result.error??result.stderr}`);
    }
  });

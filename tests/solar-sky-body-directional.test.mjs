import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const h=await loadRayTransport('specular'),api=h.window.EngineReliefDirectionalBuilder,range=h.builder.functionRange;
const file='specular-solar-lighting.wgsl';
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false};
const graphs=[false,true].map(lineLighting=>h.manifest.buildSpecularTransportWGSL(h.ray,{...params,lineLighting}));
const apply=g=>api.applySolarSkyBodyDirectionalGraph(g,range);
const fnv=text=>{let n=2166136261;for(const c of text)n=Math.imul(n^c.charCodeAt(0),16777619)>>>0;return n;};
// Independent regression oracle from git a5e97691 tools/candidates/solar-sky-body-directional.mjs.
// Hashes are the archived composed function bodies before the mechanical namespace rename.
const archived={parentERPDirectionalTrace:0xbae7d505,globalReliefPointLocalTrace:0xce791548,
  globalReliefTraceSample:0xbf21c50d,intersectGlobalReliefDistance:0xb3525c92,
  intersectGravityBodyDistanceHit:0x3e6a122c,intersectGravityBody:0xd540cb76};
const bodyCall='  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
const replaceSource=(graph,source)=>({...graph,files:{...graph.files,[file]:source}});

test('frozen shared IIFE API, graph/manifest identities and ordinary source remain unchanged',()=>{
  assert.notEqual(graphs[0].files[file],graphs[1].files[file],'lineLighting OFF/ON must generate distinct Solar sources');
  const source=readFileSync(new URL('../shaders/webgpu/ray-relief-directional.js',import.meta.url),'utf8');
  const isolated={window:{}};vm.runInNewContext(source,isolated);
  assert.ok(Object.isFrozen(isolated.window.EngineReliefDirectionalBuilder));
  assert.equal(typeof isolated.window.EngineReliefDirectionalBuilder.applySolarSkyBodyDirectionalGraph,'function');
  assert.doesNotMatch(source,/\bimport\s|\brequire\s*\(|tools\/candidates|\bfetch\s*\(/);
  for(const graph of graphs){
    const before=JSON.stringify(graph),frozen=Object.freeze({...graph,files:Object.freeze({...graph.files})}),candidate=apply(frozen);
    assert.equal(candidate.manifest,graph.manifest);
    assert.deepEqual(Object.keys(candidate.files),Object.keys(graph.files));
    for(const name of Object.keys(graph.files))if(name!==file)assert.equal(candidate.files[name],graph.files[name]);
    assert.equal(JSON.stringify(graph),before);
    assert.equal(JSON.stringify(h.manifest.buildSpecularTransportWGSL(h.ray,{...params,lineLighting:graph===graphs[1]})),before);
  }
});

test('all six cloned bodies match archived measured-source hashes with exact namespaced calls',()=>{
  for(const graph of graphs){
    const source=apply(graph).files[file];
    assert.equal((source.match(/\bfn solarSkyBody_/g)||[]).length,6);
    for(const [name,hash] of Object.entries(archived)){
      const clone=range(source,'solarSkyBody_'+name).text;
      assert.equal(fnv(clone.replace(/\bsolarSkyBody_/g,'')),hash,name);
      for(const dependency of Object.keys(archived))assert.doesNotMatch(clone,new RegExp('(?<![A-Za-z0-9_])'+dependency+'\\s*\\('));
    }
    const parent=range(source,'solarSkyBody_parentERPDirectionalTrace').text;
    assert.match(parent,/field > 0\.05/);assert.match(parent,/\* 0\.999;/);assert.match(parent,/\* 1\.001;/);
    assert.match(parent,/currentHeight >= globalRelief\[4\] - 4\.0/);
    assert.doesNotMatch(parent,/abs\(dot\(rd, direction\)\) > 0\.05/);
  }
});

test('sole original change is the camera-origin sky body call; original Sun/OD/field/solver chain is exact',()=>{
  for(const graph of graphs){
    const old=graph.files[file],candidate=apply(graph).files[file];
    const names=[...old.matchAll(/\bfn ([A-Za-z_]\w*)\(/g)].map(match=>match[1]);
    for(const name of names){
      const original=range(old,name).text,actual=range(candidate,name).text;
      assert.equal(actual,name==='getSkyColorInternal'
        ?original.replace(bodyCall,bodyCall.replace('intersectGravityBody(','solarSkyBody_intersectGravityBody(')):original,name);
    }
    const appended=candidate.indexOf('\n\nfn solarSkyBody_');assert.ok(appended>0);
    assert.equal(candidate.slice(0,appended).replace('let bodyBlockRay = solarSkyBody_intersectGravityBody(',
      'let bodyBlockRay = intersectGravityBody('),old);
    assert.equal((range(candidate,'getSkyColorInternal').text.match(/solarSkyBody_/g)||[]).length,1);
  }
});

test('canonical dependencies, constants, duplicate functions, namespaces and range drift fail closed',()=>{
  const graph=graphs[0],source=graph.files[file];
  for(const name of ['getSkyColorInternal','specularSolarLight','globalReliefField','globalReliefPointLocalTrace',
    'globalReliefTraceSample','intersectGlobalReliefDistance','intersectGravityBodyDistanceHit','intersectGravityBody',
    'globalReliefFineCoordinate','globalReliefFineWeight','globalReliefPrimaryHeight','globalReliefSampleHeight',
    'globalReliefParentVersion','globalReliefDirection','globalReliefLatLon','globalReliefRadialAltitude',
    'globalReliefIntervalProduct','globalReliefPointVector','globalReliefPointTraceDistance']){
    const original=range(source,name).text;
    assert.throws(()=>apply(replaceSource(graph,source.replace(original,original.replace('{','{\n// drift')))),/drift/);
  }
  assert.throws(()=>apply(replaceSource(graph,source+'\n'+range(source,'globalReliefField').text)),/range drift|Expected one globalReliefField/);
  assert.throws(()=>apply(replaceSource(graph,source+'\nfn solarSkyBody_conflict(){}')),/Unmodified/);
  assert.throws(()=>apply(replaceSource(graph,source.replace('const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;',
    'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.4;'))),/constant drift/);
  assert.throws(()=>apply(apply(graph)),/Unmodified/);
  for(const wrong of [()=>null,()=>({start:-1,end:2,text:''}),
    (s,n)=>{const r=range(s,n);return {...r,end:r.end+1};}])assert.throws(()=>api.applySolarSkyBodyDirectionalGraph(graph,wrong),/range drift/);
});

test('unknown/wet/missing-relief graphs and invalid selectors are rejected without graph mutation',()=>{
  const graph=graphs[0];
  for(const bad of [null,{}, {...graph,manifest:{...graph.manifest,entryPoint:'glassMain'}},
    {...graph,manifest:{...graph.manifest,recordType:'SpecularContinuationPixel'}},
    {...graph,manifest:{...graph.manifest,primaryWater:true}},replaceSource(graph,undefined)]){
    assert.throws(()=>apply(bad),/Dry SpecularSolarLighting/);
  }
  assert.throws(()=>api.applySolarSkyBodyDirectionalGraph(graph),/functionRange/);
  const noRelief=h.manifest.buildSpecularTransportWGSL(h.ray,{...params,globalRelief:false});
  assert.throws(()=>apply(noRelief),/drift|missing|not found|Expected one globalReliefField/i);
  assert.throws(()=>apply(replaceSource(graph,' '.repeat(2*1024*1024+1))),/Unmodified/);
});

const fallback=fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe',import.meta.url));
const validator=process.env.AIR_WGSL_VALIDATOR||(existsSync(fallback)?fallback:null);
test('actual Naga selected dry Solar with line-light OFF/ON (not GPU/image acceptance)',{skip:!validator},()=>{
  for(const graph of graphs){
    const candidate=apply(graph),input=h.window.EngineWgslModuleSelector.selectStageModuleSource(candidate.files[file],graph.manifest.entryPoint);
    const result=spawnSync(validator,[],{input,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {applyParentERPDirectionalSource as originalParent} from '../tools/candidates/parent-erp-directional.mjs';

const h=await loadRayTransport('specular'),range=h.builder.functionRange,api=h.window.EngineReliefDirectionalBuilder;
const file='specular-solar-lighting.wgsl',params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false};
const graphs=[false,true].map(lineLighting=>h.manifest.buildSpecularTransportWGSL(h.ray,{...params,lineLighting}));
const apply=g=>api.applySolarParentERPDirectionalGraph(g,range);
const fnv=text=>{let v=2166136261;for(const c of text)v=Math.imul(v^c.charCodeAt(0),16777619)>>>0;return v;};
const graphSource=(graph,source)=>({...graph,files:{...graph.files,[file]:source}});
const oldReturn=`      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);`;
const newReturn=`      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);`;
function projection(original,candidate){
  assert.equal(candidate,originalParent(original,range),'exact original parent-only source transform');
  assert.equal(fnv(range(candidate,'parentERPDirectionalTrace').text),0x20b975e0);
  assert.equal(range(candidate,'globalReliefTraceSample').text,
    range(original,'globalReliefTraceSample').text.replace(oldReturn,newReturn));
  for(const match of original.matchAll(/\bfn ([A-Za-z_]\w*)\(/g)){
    const name=match[1];if(name!=='globalReliefTraceSample')assert.equal(range(candidate,name).text,range(original,name).text,name);
  }
  assert.doesNotMatch(candidate,/solarSkyBody_|blendERP|currentHeight|solarSkyCameraContext/);
  const helper=range(candidate,'parentERPDirectionalTrace').text;
  assert.match(helper,/field > 0\.05/);assert.match(helper,/abs\(dot\(rd, direction\)\) > 0\.05 \* rdLen/);
  assert.match(helper,/\* 0\.9999;/);assert.match(helper,/\* 1\.0001;/);
  assert.doesNotMatch(helper,/\* 0\.999;|\* 1\.001;/);
}

test('actual dry lineLighting OFF/ON graphs: parent-only projection, no other functions/files/default changes',()=>{
  assert.notEqual(graphs[0].files[file],graphs[1].files[file]);
  assert.ok(Object.isFrozen(api));assert.equal(typeof api.applySolarParentERPDirectionalGraph,'function');
  for(const graph of graphs){
    const before=JSON.stringify(graph),frozen=Object.freeze({...graph,files:Object.freeze({...graph.files})}),result=apply(frozen);
    assert.equal(result.manifest,graph.manifest);assert.deepEqual(Object.keys(result.files),Object.keys(graph.files));
    for(const name of Object.keys(graph.files))if(name!==file)assert.equal(result.files[name],graph.files[name]);
    projection(graph.files[file],result.files[file]);assert.equal(JSON.stringify(graph),before);
  }
});

test('wet/invalid/already transformed graphs, canonical dependency/constant/range drift reject',()=>{
  const graph=graphs[0],source=graph.files[file];
  for(const wrong of [null,{}, {...graph,manifest:{...graph.manifest,entryPoint:'glassMain'}},
    {...graph,manifest:{...graph.manifest,primaryWater:true}}, {...graph,manifest:{...graph.manifest,recordType:'SpecularContinuationPixel'}},
    graphSource(graph,undefined)])assert.throws(()=>apply(wrong),/Dry SpecularSolarLighting/);
  assert.throws(()=>apply(apply(graph)),/Unmodified/);
  assert.throws(()=>apply(api.applySolarSkyBodyDirectionalGraph(graph,range)),/Unmodified/);
  for(const name of ['globalReliefFineCoordinate','globalReliefFineWeight','globalReliefPrimaryHeight','globalReliefSampleHeight',
    'globalReliefParentVersion','globalReliefDirection','globalReliefLatLon','globalReliefRadialAltitude',
    'globalReliefIntervalProduct','globalReliefPointVector','globalReliefPointTraceDistance','globalReliefTraceSample','intersectGlobalReliefDistance']){
    const body=range(source,name).text;
    assert.throws(()=>apply(graphSource(graph,source.replace(body,body.replace('{','{\n// drift')))),/drift/);
  }
  assert.throws(()=>apply(graphSource(graph,source.replace('const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;',
    'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.4;'))),/constant drift/);
  assert.throws(()=>api.applySolarParentERPDirectionalGraph(graph,()=>({start:-1,end:0,text:''})),/range drift/);
  assert.throws(()=>api.applySolarParentERPDirectionalGraph(graph),/functionRange/);
  assert.throws(()=>apply(graphSource(graph,' '.repeat(2*1024*1024+1))),/budget/);
});

const artifact=process.env.AIR_SOLAR_PIXEL_WITNESS||fileURLToPath(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url));
test('retained serial232 baseline captured Solar source gets the same original helper and unchanged chain',{skip:!existsSync(artifact)},async()=>{
  const raw=readFileSync(artifact),bytes=new Uint8Array(artifact.endsWith('.gz')?gunzipSync(raw,{maxOutputLength:72*1024*1024}):raw);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6');
  const packet=await unpackSolarWitness(bytes),source=new TextDecoder('utf-8',{fatal:true}).decode(packet.sections['baseline-wgsl']);
  const result=apply(graphSource(graphs[0],source));projection(source,result.files[file]);
  assert.equal(range(result.files[file],'getSkyColorInternal').text,range(source,'getSkyColorInternal').text);
});

const fallback=fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe',import.meta.url));
const validator=process.env.AIR_WGSL_VALIDATOR||(existsSync(fallback)?fallback:null);
test('actual Naga selected parent-only dry Solar, genuine lineLighting OFF/ON; not GPU acceptance',{skip:!validator},()=>{
  for(const graph of graphs){
    const code=h.window.EngineWgslModuleSelector.selectStageModuleSource(apply(graph).files[file],graph.manifest.entryPoint);
    const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  }
});

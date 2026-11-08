// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL, elideRegionalCoarseParent } from '../shaders/webgpu/regional-parent-elision.mjs';
import { transformPrimaryRegionalStage as transform, PRIMARY_REGIONAL_BASE_SHA256,
  PRIMARY_REGIONAL_CANDIDATE_SHA256, PRIMARY_REGIONAL_MANIFEST } from '../tools/primary-regional-elision.mjs';
import { parsePrimaryRegionalCompileArgs } from '../tools/primary-regional-compile.mjs';

const host=await loadRayTransport('specular'), selector=host.window.EngineWgslModuleSelector;
const code=host.manifest.buildRayPassWGSL(host.ray,'trace',CURRENT_SPECULAR_PARAMS);
const sha=x=>createHash('sha256').update(x).digest('hex');
const stage={schemaVersion:1,kind:'isolated-primary-from-retained-scene',
  captureSha256:'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b',
  sourceSha256:PRIMARY_REGIONAL_BASE_SHA256,code,entryPoint:'traceMain',width:788,height:559,
  dispatch:[99,70,1],ordinaryFrame:false,historicalGBufferIsOracle:false,performanceAccepted:false,fps:null,
  bindGroups:[{entries:[]},{entries:['rgba32float','rgba16float','rgba16float','rgba16float'].map((format,binding)=>
    ({binding,visibility:4,storageTexture:{access:'write-only',format,viewDimension:'2d'}}))}],
  extra:{retained:['untouched']}};
const fn=(s,n)=>selector.functionRange(s,n).text;

test('entry-v0 historical: fresh default Primary generator matches frozen base and exact shared candidate',()=>{
  assert.equal(sha(code),PRIMARY_REGIONAL_BASE_SHA256);
  assert.equal(PRIMARY_REGIONAL_BASE_SHA256,'cfd6712d96424c3a52543adaab33dbb6ba498e6f17d781de07f30f1d02ee6b78');
  const candidate=transform(stage,selector);
  assert.equal(fn(code,'globalReliefPrimaryHeight'),REGIONAL_HEIGHT_ORIGINAL);
  assert.equal(fn(candidate.code,'globalReliefPrimaryHeight'),REGIONAL_HEIGHT_SINGLE_CALL);
  assert.equal(candidate.code,elideRegionalCoarseParent(code,selector.functionRange));
  assert.equal(sha(candidate.code),PRIMARY_REGIONAL_CANDIDATE_SHA256);
  assert.equal(PRIMARY_REGIONAL_CANDIDATE_SHA256,'d6222739fed970f2fff875b4d043067bf8144ed882a3183b14977cdfa37c1c2f');
  // A QA sidecar transform must not change ordinary generator routing.
  assert.equal(host.manifest.buildRayPassWGSL(host.ray,'trace',CURRENT_SPECULAR_PARAMS),code);
});

test('entry-v0 historical: one exact reversible kernel edit leaves every other function and all ABI unchanged',()=>{
  const candidate=transform(stage,selector);
  assert.equal(candidate.code.replace(REGIONAL_HEIGHT_SINGLE_CALL,REGIONAL_HEIGHT_ORIGINAL),code);
  for(const [,name]of selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)){
    if(name!=='globalReliefPrimaryHeight')assert.equal(fn(candidate.code,name),fn(code,name),name);
  }
  assert.deepEqual(candidate.bindGroups,stage.bindGroups);assert.deepEqual(candidate.dispatch,stage.dispatch);
  assert.equal(candidate.kind,stage.kind);assert.equal(candidate.entryPoint,'traceMain');
  assert.equal(candidate.sourceVariant,'primary-regional-parent-elision');
  assert.equal(candidate.qaOnly,true);
  for(const k of ['compileAccepted','qualityAccepted','performanceAccepted','ordinaryAccepted','portableWgslCertificate'])assert.equal(candidate.candidateAdmission[k],false);
  assert.ok(Object.isFrozen(PRIMARY_REGIONAL_MANIFEST));
});

test('entry-v0 historical: caller data/layouts remain owned and complete sidecar/source drift rejects',()=>{
  const original=structuredClone(stage),candidate=transform(stage,selector);
  candidate.bindGroups[1].entries[0].storageTexture.access='read-only';candidate.extra.retained.push('new');
  assert.deepEqual(stage,original);
  for(const patch of [{code:code+' '},{sourceSha256:'0'.repeat(64)},{captureSha256:'0'.repeat(64)},
    {entryPoint:'specularMain'},{width:789},{dispatch:[32,32,1]},{dispatch:Array(3)},{ordinaryFrame:true},
    {historicalGBufferIsOracle:true},{sourceVariant:'already-transformed'}])assert.throws(()=>transform({...stage,...patch},selector));
  assert.throws(()=>transform(stage,{}));assert.throws(()=>transform(transform(stage,selector),selector));
  const bad=structuredClone(stage);bad.bindGroups[1].entries[0].storageTexture.format='rgba16float';
  assert.throws(()=>transform(bad,selector));
});

test('entry-v0 historical: compile CLI accepts only explicit modes and absolute local index.js paths without launching Dawn',()=>{
  const modulePath=fileURLToPath(new URL('../node_modules/webgpu/index.js',import.meta.url));
  for(const mode of ['original','candidate'])assert.deepEqual(parsePrimaryRegionalCompileArgs(['stage.json',modulePath,mode]),{file:'stage.json',modulePath,mode});
  for(const args of [[],['stage.json',modulePath,'auto'],['stage.json','index.js','original'],
    ['stage.json','https://example.com/index.js','candidate'],['stage.json',modulePath+'?dump=1','candidate'],
    ['stage.json',modulePath,'candidate','extra']])assert.throws(()=>parsePrimaryRegionalCompileArgs(args));
});

const validator=process.env.AIR_WGSL_VALIDATOR||process.env.AIR_WGSL_VALIDATE
  ||[fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: existing Naga validates original and candidate Primary without GPU execution',{skip:!validator||!existsSync(validator)},()=>{
  for(const source of [code,transform(stage,selector).code]){
    const r=spawnSync(validator,[],{input:source,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  }
});

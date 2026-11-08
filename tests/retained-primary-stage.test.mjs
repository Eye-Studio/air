// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { buildRetainedPrimaryStage,RETAINED_PRIMARY_CAPTURE } from '../tools/retained-primary-stage.mjs';
const host=await loadRayTransport('specular');
const ids=['specularPrepare','specularExpand','specularLighting','specularSolarLighting','specularCompose'];
const metadata={schemaVersion:1,kind:'single-frame-specular-capture',transport:{plan:{recordStride:384},passGrouping:'grouped'},validationErrors:[],
  frame:{viewWidth:788,viewHeight:559,targetWidth:788,targetHeight:559,viewOffsetX:0,viewSlot:0},
  manifest:{stages:ids.map(id=>({id,entryPoint:'specularMain',code:'fn specularMain() {}',bindGroups:[{entries:[]}]}))}};
test('entry-v0 historical: literal current trace with independent four-target layout and whole-view dispatch',()=>{
  const stage=buildRetainedPrimaryStage(metadata,host);
  assert.equal(stage.code,host.manifest.buildRayPassWGSL(host.ray,'trace',CURRENT_SPECULAR_PARAMS));
  assert.deepEqual(stage.dispatch,[Math.ceil(stage.width/8),Math.ceil(stage.height/8),1]);
  assert.equal(stage.captureSha256,RETAINED_PRIMARY_CAPTURE);
  assert.equal(stage.bindGroups.length,2);assert.equal(stage.bindGroups[1].entries.length,4);
  assert.ok(stage.bindGroups[1].entries.every(e=>e.storageTexture.access==='write-only'));
  for(const key of ['ordinaryFrame','performanceAccepted','historicalGBufferIsOracle'])assert.equal(stage[key],false);
  assert.equal(stage.fps,null);assert.notEqual(stage.bindGroups[0],metadata.manifest.stages[0].bindGroups[0]);
});
test('entry-v0 historical: wrong views and diagnostic/invalid captures reject before reconstruction',()=>{
  for(const frame of [{viewWidth:787},{viewHeight:560},{targetWidth:789},{targetHeight:558},{viewSlot:1},{viewOffsetX:1}]){
    const bad=structuredClone(metadata);Object.assign(bad.frame,frame);assert.throws(()=>buildRetainedPrimaryStage(bad,host));
  }
  assert.throws(()=>buildRetainedPrimaryStage({...metadata,qaDiagnostic:true},host));
});
const validator=process.env.AIR_WGSL_VALIDATOR||process.env.AIR_WGSL_VALIDATE
  ||[fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: actual Naga validates current trace stage',{skip:!validator||!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:buildRetainedPrimaryStage(metadata,host).code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
});

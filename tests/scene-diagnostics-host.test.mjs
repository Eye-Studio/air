import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start=source.indexOf('function captureSceneDiagnostics() {'),end=source.indexOf('\nconst diagnosticsButton',start);
assert.ok(start>=0&&end>start);
function context(rhi){
  const calls=[],doc={baseURI:'https://example.invalid/ground/?secret=do-not-export',visibilityState:'visible',hasFocus:()=>true,
    scripts:[{src:'https://example.invalid/app.ab12cd34ef.js?token=hidden'},
      {src:'https://example.invalid/character.aa55bb66cc.js'},
      {src:'https://foreign.invalid/app.99999.js'}, {src:'chrome-extension://private/installHook.js'}]};
  const value={rhi,rhiCreationPromise:null,rocketMission:true,ACTIVE_SCENE:'earth',document:doc,URL,
    exposureDecisionSource:'uninitialized',exposureDecisionLuma:null,exposureDecisionMeter:null,
    exposureDecisionTarget:null,exposureDecisionFrameTime:null,currentExposure:1,
    exposureSceneLuma:.18,virtualFStop:5.6,virtualISO:100,autoISO:true,gpuExposureEnabled:true,
    window:{EngineSettingsRegistry:{readInitialState(){calls.push('controls');return{fov:120,shadowMethod:3};}},
      EngineFramePerf:{snapshotActive(document){assert.strictEqual(document,doc);calls.push('existing-session');return null;}}}};
  vm.createContext(value);vm.runInContext(source.slice(start,end),value);return{value,calls};
}
test('report host reads encoded values separately from UI and never creates a profiling session or exports page URLs',()=>{
  const packed={format:'cpu-f32-u32/v1',wordCount:128,words:[123]};
  const active={format:'air-active-pipeline-preparation/v1',scope:'active',stageDistinction:'combined-cache',
    capturedAtMs:12,activeLeafId:'directLighting',activeLeafOwner:'direct',queued:[],preparing:[
      {id:'directLighting',label:'Direct · pipeline',state:'preparing',owner:'direct',queuedAt:1,startedAt:4,
        finishedAt:null,queueMs:3,preparationMs:null,durationMs:null,elapsedMs:8}],terminal:[]};
  let reliefReads=0,activeReads=0;
  const {value,calls}=context({
    getEncodedViewUniforms:()=>packed,
    getReliefSourceStatus:()=>{reliefReads++;return{current:'point-pair-v3-v4',state:'ready',preparation:[{id:'target-only'}]};},
    getActivePipelinePreparationStatus:()=>{activeReads++;return active;},
  });
  const report=value.captureSceneDiagnostics();assert.strictEqual(report.encodedView,packed);
  assert.equal(report.uiControls.fov,120);assert.equal(report.scene,'rocket');assert.equal(report.framePerformance,null);
  assert.deepEqual(Array.from(report.assets),['/app.ab12cd34ef.js','/character.aa55bb66cc.js']);
  assert.deepEqual(calls,['controls','existing-session']);
  assert.ok(!JSON.stringify(report).includes('do-not-export'));assert.ok(!JSON.stringify(report).includes('hidden'));
  assert.equal(reliefReads,1);assert.equal(activeReads,1);
  assert.strictEqual(report.activePipelinePreparation,active);
  assert.notEqual(report.renderer.reliefSource.preparation,active.preparing);
  assert.equal(report.renderer.reliefSource.preparation[0].id,'target-only');
});
test('pending renderer is explicit rather than invented zero timing or GPU data',()=>{
  const {value}=context(null);value.rhiCreationPromise={pending:true};
  const report=value.captureSceneDiagnostics();assert.equal(report.rendererPending,true);assert.equal(report.encodedView,null);
  assert.equal(report.activePipelinePreparation,null);
  assert.equal(report.renderer.core,null);assert.equal(report.renderer.gpuTiming,null);
  assert.equal(report.exposure.source,'uninitialized');assert.equal(report.exposure.selectedMeter,null);
});

test('exposure export uses the retained decision without requesting another GPU reading',()=>{
  const {value}=context({getSceneLuminance(){throw Error('Unexpected GPU poll');}});
  value.exposureDecisionSource='gpu-meter';value.exposureDecisionTarget=160;
  value.exposureDecisionMeter={sequence:7,luminance:1e-4,darkEmpty:true};
  const report=value.captureSceneDiagnostics();
  assert.strictEqual(report.exposure.selectedMeter,value.exposureDecisionMeter);
  assert.equal(report.exposure.targetExposure,160);
  assert.match(report.exposure.scope,/not necessarily/);
});

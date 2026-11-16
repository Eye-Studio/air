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
    diagnosticClock:null,precisionQA:false,simulationDate:new Date('2026-11-14T01:53:16.000Z'),timeScale:1,
    exposureDecisionSource:'uninitialized',exposureDecisionLuma:null,exposureDecisionMeter:null,
    exposureDecisionTarget:null,exposureDecisionFrameTime:null,currentExposure:1,
    exposureSceneLuma:.18,virtualFStop:5.6,virtualISO:100,autoISO:true,gpuExposureEnabled:true,
    window:{EngineSettingsRegistry:{readInitialState(){calls.push('controls');return{fov:120,shadowMethod:3};}},
      EngineFramePerf:{snapshotActive(document){assert.strictEqual(document,doc);calls.push('existing-session');return null;}}}};
  vm.createContext(value);vm.runInContext(source.slice(start,end),value);return{value,calls};
}
test('report host reads encoded values separately from UI and never creates a profiling session or exports page URLs',()=>{
  const packed={format:'cpu-f32-u32/v1',wordCount:128,words:[123]};
  const {value,calls}=context({getEncodedViewUniforms:()=>packed,getReliefSourceStatus:()=>({current:'point-pair-v3-v4',state:'ready'})});
  const report=value.captureSceneDiagnostics();assert.strictEqual(report.encodedView,packed);
  assert.equal(report.uiControls.fov,120);assert.equal(report.scene,'rocket');assert.equal(report.framePerformance,null);
  assert.deepEqual(Array.from(report.assets),['/app.ab12cd34ef.js','/character.aa55bb66cc.js']);
  assert.deepEqual(calls,['controls','existing-session']);
  assert.ok(!JSON.stringify(report).includes('do-not-export'));assert.ok(!JSON.stringify(report).includes('hidden'));
});

test('host reports the actual fixed clock and ordinary rate independently of UI',()=>{
  const {value}=context(null);
  assert.equal(value.captureSceneDiagnostics().worldClock.mode,'advancing');
  value.diagnosticClock={paused:true}; value.timeScale=0;
  const clock=value.captureSceneDiagnostics().worldClock;
  assert.equal(clock.mode,'fixed-qa');assert.equal(clock.rate,0);
  assert.equal(clock.utcISO,'2026-11-14T01:53:16.000Z');
});
test('export includes existing pipeline queue records without compiling or polling GPU',()=>{
  const preparation=Object.freeze({reliefSourceCapability:'point-pair-v3-v4',cloudTransport:false,
    stages:Object.freeze([Object.freeze({id:'directLighting',state:'preparing',queuedAt:1,startedAt:2,
      finishedAt:null,queueMs:1,preparationMs:null,durationMs:null})])});
  let reads=0;
  const {value}=context({getPipelinePreparationStatus(){reads++;return preparation;},
    waitForGpu(){throw Error('No GPU wait');},ensureReflectionPasses(){throw Error('No preparation request');}});
  assert.strictEqual(value.captureSceneDiagnostics().renderer.preparation,preparation);
  assert.equal(reads,1);
  assert.equal(context(null).value.captureSceneDiagnostics().renderer.preparation,null);
});
test('pending renderer is explicit rather than invented zero timing or GPU data',()=>{
  const {value}=context(null);value.rhiCreationPromise={pending:true};
  const report=value.captureSceneDiagnostics();assert.equal(report.rendererPending,true);assert.equal(report.encodedView,null);
  assert.equal(report.renderer.core,null);assert.equal(report.renderer.gpuTiming,null);
  assert.equal(report.exposure.source,'uninitialized');assert.equal(report.exposure.selectedMeter,null);
});

test('exposure diagnostic retains the decision input and classification without polling GPU',()=>{
  const {value}=context({getSceneLuminance(){throw Error('Export must not request another measurement');}});
  value.exposureDecisionSource='gpu-meter';value.exposureDecisionLuma=1e-4;
  value.exposureDecisionMeter={sequence:7,measuredAt:1234,samples:0,darkSamples:256,darkEmpty:true,luminance:1e-4};
  value.exposureDecisionTarget=160;value.exposureDecisionFrameTime=1300;
  const report=value.captureSceneDiagnostics();
  assert.equal(report.exposure.source,'gpu-meter');assert.equal(report.exposure.targetExposure,160);
  assert.strictEqual(report.exposure.selectedMeter,value.exposureDecisionMeter);
  assert.match(report.exposure.scope,/not necessarily/);
});

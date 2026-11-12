import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start=source.indexOf('  const measuredExposure = autoISO && gpuExposureEnabled');
const end=source.indexOf('\n  renderCameraHud(',start);
assert.ok(start>=0&&end>start);
function run({meter=null,autoISO=true,gpuExposureEnabled=true}={}){
  const context={autoISO,gpuExposureEnabled,rhi:{getSceneLuminance:()=>meter},
    performance:{now:()=>5000},timeMs:4900,effectiveFov:60,dt:1,
    viewCamPos:{},fwd:{},sunDir:{},headlamp:{},
    estimateCameraSceneLuminance:()=>.984,cameraFocalMmFromFov:()=>7,
    apertureSlider:{value:'50'},expApproach:(_a,b)=>b,
    virtualFocalMm:7,virtualFStop:5.6,virtualApertureMm:1,virtualISO:100,
    currentExposure:1,exposureSceneLuma:.18,
    exposureDecisionSource:'uninitialized',exposureDecisionFrameTime:null,
    exposureDecisionMeter:null,exposureDecisionLuma:null,exposureDecisionTarget:null};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  return context;
}
test('actual camera branch records fresh dark-empty GPU classification and chosen exposure',()=>{
  const meter={luminance:1e-4,measuredAt:4900,sequence:8,samples:0,darkSamples:256,darkEmpty:true};
  const result=run({meter});
  assert.equal(result.exposureDecisionSource,'gpu-meter');
  assert.strictEqual(result.exposureDecisionMeter,meter);
  assert.equal(result.exposureDecisionLuma,1e-4);assert.equal(result.exposureDecisionTarget,160);
  assert.equal(result.exposureDecisionFrameTime,4900);
});
test('stale/unavailable/disabled metering is explicit fallback, not a fabricated dark measurement',()=>{
  for(const options of [{},{meter:{luminance:1e-4,measuredAt:1999}},
    {meter:{luminance:1e-4,sampledAt:1999,measuredAt:4900}},
    {meter:{luminance:1e-4,sampledAt:6000,measuredAt:4900}},
    {gpuExposureEnabled:false}]){
    const result=run(options);assert.equal(result.exposureDecisionSource,'fallback');
    assert.equal(result.exposureDecisionLuma,.984);
    assert.equal(result.exposureDecisionTarget,.24/.984);
  }
});
test('manual exposure records no auto target or claimed GPU measurement',()=>{
  const result=run({autoISO:false});
  assert.equal(result.exposureDecisionSource,'manual');assert.equal(result.exposureDecisionMeter,null);
  assert.equal(result.exposureDecisionLuma,null);assert.equal(result.exposureDecisionTarget,null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {splitPrimarySkyViewWGSL} from '../shaders/webgpu/primary-sky-view-split.mjs';

const h=await loadRayTransport('direct');
const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false,
  cloudTransport:false,globalRelief:true,proPrimarySkyMiss:true,pointSampleFusion:false,
  reliefDirectionalBounds:false,solarParentDirectionalBounds:false};
const canonical=h.manifest.buildDirectTransportWGSL(h.ray,params).files['direct-prepare.wgsl'];
const selector=h.window.EngineWgslModuleSelector;
const split=()=>splitPrimarySkyViewWGSL(canonical,selector);

test('factor only common view terms and preserve ray-dependent sky body',()=>{
  const result=split();
  assert.deepEqual(result.abi,{group:3,binding:0,bytes:16,format:'vec4f(transmittance.rgb, visibility)'});
  const original=selector.functionRange(canonical,'getPrimarySkyColorFromProMiss').text;
  const consumer=selector.functionRange(result.consumer,'getPrimarySkyColorFromProMiss').text;
  const begin=original.indexOf('  let atmosphereRadiusForSun ='),end=original.indexOf('  let sunViewLuma =');
  const restored=consumer.replace('  let sunVisible = primarySkyViewState.value.w * skyVisible;',
    '  let sunVisible = sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible;')
    .replace('  let sunViewTransmittance = primarySkyViewState.value.xyz;\n',original.slice(begin,end));
  assert.equal(restored,original,'Every other F32 operation/branch must be identical');
  const producer=selector.functionRange(result.producer,result.producerEntryPoint).text;
  assert.doesNotMatch(producer,/\brd\b|skyVisible|integrateAtmosphereSegment/);
  assert.match(producer,/sunVisibilityFromCamera\(sunDir\) \* sunVisibilityFromScene\(sunDir\)/);
  assert.match(producer,/uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS/);
  assert.match(producer,/if \(u.atmosphereParams.z > 0.5\)/);
  assert.match(producer,/if \(sunViewOd < 0.0\)/);
  assert.match(producer,/betaR \+ betaM \* 0.35/);
  assert.match(consumer,/integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
  assert.match(result.producer,/@workgroup_size\(1\)/);
});
test('ordinary factory bytes and entry points stay untouched; line endings normalize',()=>{
  const before=h.manifest.buildDirectTransportWGSL(h.ray,params).files['direct-prepare.wgsl'];
  split();
  assert.equal(h.manifest.buildDirectTransportWGSL(h.ray,params).files['direct-prepare.wgsl'],before);
  assert.deepEqual(splitPrimarySkyViewWGSL(canonical.replaceAll('\n','\r\n'),selector),split());
  assert.equal(selector.functionRange(split().consumer,'directMain').text,selector.functionRange(canonical,'directMain').text);
});
test('unqualified source, altered formula, ABI collisions and absent helpers fail closed',()=>{
  for(const value of [null,''])assert.throws(()=>splitPrimarySkyViewWGSL(value,selector));
  assert.throws(()=>splitPrimarySkyViewWGSL(canonical,{}),/selector/);
  for(const collision of ['@group(3) @binding(0) var<storage,read> other:array<f32>;','@group ( 3 ) @binding(0) var<storage,read> other:array<f32>;','struct PrimarySkyViewState {x:f32,}'])
    assert.throws(()=>splitPrimarySkyViewWGSL(collision+canonical,selector),/collision/);
  for(const [from,to]of [['betaM * 0.35','betaM * 0.5'],['sunVisibilityFromScene(sunDir) * skyVisible','skyVisible * sunVisibilityFromScene(sunDir)'],
    ['fn getPrimarySkyColorFromProMiss(rd: vec3f)','fn getPrimarySkyColorFromProMiss(rd: vec4f)']])
    assert.throws(()=>splitPrimarySkyViewWGSL(canonical.replace(from,to),selector));
});

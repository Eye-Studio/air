import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {restoreSkyCameraAdmission,restoreSkyCameraAdmissionIfPresent} from './helpers/historical-sky-camera-admission.mjs';
const h=await loadRayTransport('direct'),{ray}=h,selector=h.window.EngineWgslModuleSelector;

test('only exact-zero disk and glare skip camera depth; atmospheric scattering remains unconditional',()=>{
  const s=ray.createRaySkyWGSL();
  assert.match(s,/u\.atmosphereParams\.z > 0\.5 && \(disk != 0\.0 \|\| sunGlareBase != 0\.0\)/);
  assert.equal(s.split('let sunViewOd = opticalDepthToSun(').length,2);
  assert.ok(s.indexOf('let sunGlareBase =')<s.indexOf('let sunViewOd ='));
  assert.ok(s.indexOf('let atmosphere = integrateAtmosphereSegment(')>s.indexOf('let rawSunDisk ='));
  assert.doesNotMatch(s,/sunGlareBase\s*[<>]=?\s*/);assert.doesNotMatch(s,/@group\(|@binding\(/);
});
test('historical inverse rejects altered guard, arithmetic and legacy input rather than repinning',()=>{
  const s=ray.createRaySkyWGSL(),old=restoreSkyCameraAdmission(s);
  assert.throws(()=>restoreSkyCameraAdmission(old));assert.equal(restoreSkyCameraAdmissionIfPresent(old),old);
  for(const [a,b]of [['disk != 0.0','disk > 0.001'],['sunGlareBase != 0.0','sunGlareBase > 0.0'],
    ['sunGlareBase * sunViewLuma','sunViewLuma * sunGlareBase'],['betaM * 0.35','betaM * 0.5']])
    assert.throws(()=>restoreSkyCameraAdmission(s.replace(a,b)));
});
test('inverse restores every camera function in standalone modules, including primary clone and resolved projection',()=>{
  const source=ray.createRaySkyWGSL({proPrimarySkyMiss:true}),restored=restoreSkyCameraAdmission(source,selector);
  assert.equal(restored,restoreSkyCameraAdmission(source));
  assert.doesNotMatch(restored,/sunGlareBase/);
  for(const name of ['getSkyColorInternal','getPrimarySkyColorFromProMiss'])assert.equal(
    selector.functionRange(restored,name).text,restoreSkyCameraAdmission(selector.functionRange(source,name).text,selector));
  assert.ok(restored.startsWith(restoreSkyCameraAdmission(ray.createRaySkyWGSL())));
  const resolved=ray.createAtmosphereResolvedSkyWGSL('resolvedSky',{stellarRadiometry:true});
  const both=source+'\n'+resolved,old=restoreSkyCameraAdmission(both,selector);
  assert.doesNotMatch(old,/sunGlareBase/);assert.match(old,/let sunViewOd = skyQueries.y;/);
  assert.throws(()=>restoreSkyCameraAdmission(both.replace('fn resolvedSky(','fn unknownSky('),selector),/location/);
  assert.throws(()=>restoreSkyCameraAdmission(both.replace('disk != 0.0','disk > 0.0'),selector));
  assert.throws(()=>restoreSkyCameraAdmission(source+'\n'+selector.functionRange(source,'getSkyColorInternal').text,selector));
  const first=selector.functionRange(source,'getSkyColorInternal');
  const mixed=source.slice(0,first.start)+restoreSkyCameraAdmission(first.text)+source.slice(first.end);
  assert.throws(()=>restoreSkyCameraAdmission(mixed,selector),'Mixed restored/current camera functions are not a reviewed source');
});
test('actual direct/atmosphere admission modules pass optional Naga validation, not GPU acceptance',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
  const provider=h.manifest.createRuntimeRaySourceProvider(ray),options={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false};
  const direct=h.manifest.buildDirectTransportWGSL(provider,{...options,proPrimarySkyMiss:true,primarySkyDeferred:false}).files['direct-prepare.wgsl'];
  const atmosphere=h.manifest.buildRayPassWGSL(provider,'atmosphere',options);
  for(const code of [direct,atmosphere]){
    const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,result.stderr||result.stdout||String(result.error));
  }
});

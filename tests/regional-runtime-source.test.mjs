import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {registerRegionalReliefSource} from '../shaders/webgpu/regional-relief-registration.mjs';
const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,lineLighting:false,cloudTransport:false,reliefSourceCapability:'regional-v1'};
const graphs=Object.fromEntries(['Direct','Glass','Specular','Glossy'].map(name=>[
  name,h.manifest['build'+name+'TransportWGSL'](ray,params)]));
test('selected runtime retains graph ABI and primary fine relief in all transport families',()=>{
  for(const [name,graph]of Object.entries(graphs)){
    const full=h.manifest['build'+name+'TransportWGSL'](ray,{...params,reliefSourceCapability:'full'});
    assert.deepEqual(graph.manifest,full.manifest,'capability does not change graph ABI/schedule');
    for(const source of Object.values(graph.files))if(source.includes('fn globalReliefHeaderOk(')){
      assert.match(source,/regionalReliefSource:parent-v1-primary-fine-no-point/);
      assert.match(source,/return globalReliefPrimaryHeight\(lat, lon\);/);
    }
  }
});
const directionalMarker=/directionalDomain/;
test('regional directional rate defaults off and manifest honors explicit opt-in',()=>{
  const base=params;
  const withQA={...base,regionalDirectionalRateQA:true};
  for(const role of ['Direct','Glass','Specular','Glossy'])
    for(const code of Object.values(h.manifest['build'+role+'TransportWGSL'](ray,base).files))
      if(code.includes('fn intersectGlobalReliefDistance(')) assert.doesNotMatch(code,directionalMarker);
  for(const pass of ['trace','output','atmosphere'])
    assert.doesNotMatch(h.manifest.buildRayPassWGSL(ray,pass,base),directionalMarker);
  assert.match(h.manifest.buildRayPassWGSL(ray,'atmosphere',withQA),directionalMarker);
});
test('browser Rocket atmosphere QA gate and pro pipeline stage admission',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  const pro=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
  assert.match(app,/regionalAtmosphereDirectionalQA:\s*rocketMission/);
  assert.match(app,/regionalAtmosphereDirectionalQA'\)\s*===\s*'1'/);
  assert.match(pro,/regionalAtmosphereDirectionalQA\s*&&\s*passId\s*===\s*'atmosphere'/);
  assert.match(pro,/bank\.reliefSourceCapability\s*===\s*'regional-v1'/);
  assert.match(pro,/regionalDirectionalRateQA/);
});
test('browser/native register one shader source and browser publishes the world validator',()=>{
  const browser=readFileSync(new URL('../env/browser/modules.mjs',import.meta.url),'utf8');
  const native=readFileSync(new URL('../native/tools/assemble-shaders.mjs',import.meta.url),'utf8');
  for(const code of [browser,native])assert.match(code,/registerRegionalReliefSource/);
  assert.match(browser,/EngineReliefSourceCapability=Object.freeze\(\{[^}]*assertRegionalReliefPacket/);
  const target={};assert.equal(registerRegionalReliefSource(target),registerRegionalReliefSource(target));
  assert.ok(Object.isFrozen(target.EngineRegionalReliefSource));
  assert.throws(()=>registerRegionalReliefSource({EngineRegionalReliefSource:{}}),/Conflicting/);
});
const validator=process.env.AIR_WGSL_VALIDATOR||fileURLToPath(new URL('../native/target/debug/wgsl-validate'
  +(process.platform==='win32'?'.exe':''),import.meta.url));
test('all affected regional entry modules validate in real Naga, not GPU/image acceptance',
  {skip:existsSync(validator)?false:'Build wgsl-validate or set AIR_WGSL_VALIDATOR'},()=>{
    const sources=Object.values(graphs).flatMap(g=>Object.values(g.files));
    for(const id of ['trace','atmosphere','indirect','output'])
      sources.push(h.manifest.buildRayPassWGSL(ray,id,params));
    for(const extra of [{cloudTransport:true,lineLighting:true},
      {primaryWater:true,lineLighting:true},
      {reliefDirectionalBounds:true,solarParentDirectionalBounds:true}]){
      for(const role of ['Direct','Glass','Specular','Glossy'])
        sources.push(...Object.values(h.manifest['build'+role+'TransportWGSL'](ray,{...params,...extra}).files));
    }
    for(const code of sources){
      const result=spawnSync(validator,[],{input:code,encoding:'utf8'});assert.equal(result.status,0,result.stderr);
    }
  });

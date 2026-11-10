import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {registerRegionalReliefSource} from '../shaders/webgpu/regional-relief-registration.mjs';
import {specializeRegionalDirect} from '../tools/research/regional-relief-source.mjs';
const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,lineLighting:false,cloudTransport:false,reliefSourceCapability:'regional-v1'};
const graphs=Object.fromEntries(['Direct','Glass','Specular','Glossy'].map(name=>[
  name,h.manifest['build'+name+'TransportWGSL'](ray,params)]));
test('shared runtime Direct emits exactly the qualified regional candidate',()=>{
  const baseline=h.manifest.buildDirectTransportWGSL(ray,{...params,reliefSourceCapability:'full'});
  const qualified=specializeRegionalDirect(baseline,{functionRange:h.builder.functionRange,
    selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource});
  assert.equal(JSON.stringify(graphs.Direct.files),JSON.stringify(qualified.files));
  for(const [name,graph]of Object.entries(graphs)){
    const full=h.manifest['build'+name+'TransportWGSL'](ray,{...params,reliefSourceCapability:'full'});
    assert.deepEqual(graph.manifest,full.manifest,'capability does not change graph ABI/schedule');
    for(const source of Object.values(graph.files))if(source.includes('fn globalReliefHeaderOk(')){
      assert.match(source,/regionalReliefSource:parent-v1-primary-fine-no-point/);
      assert.match(source,/return globalReliefPrimaryHeight\(lat, lon\);/);
    }
  }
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

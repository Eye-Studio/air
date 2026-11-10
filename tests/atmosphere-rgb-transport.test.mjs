import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createHistoricalRadiometricV2Provider} from './helpers/historical-radiometric-provider.mjs';

const h=await loadRayTransport('direct'),raw=h.ray,current=createHistoricalRadiometricV2Provider(raw);
const policy=h.window.EngineAtmosphereTransport,ray=h.manifest.createRuntimeRaySourceProvider(raw);

test('RGB policy is explicit, preserves old provider and standalone segment output',()=>{
  const before=current.createRayAtmosphereWGSL();
  assert.equal(current.atmosphereTransmissionRevision,undefined);
  assert.equal(ray.atmosphereTransmissionRevision,'rgb-v1');
  assert.equal(current.createRayAtmosphereWGSL(),before);
  assert.equal(ray.createAtmosphereCooperativeSegmentPassWGSL,raw.createAtmosphereCooperativeSegmentPassWGSL);
  assert.equal(ray.createAtmosphereCooperativeEntryWGSL,raw.createAtmosphereCooperativeEntryWGSL);
  assert.throws(()=>policy.createProvider(ray),/already applied/);
  assert.throws(()=>policy.createProvider({}),/provider required/);
  assert.equal(policy.transform('fn noop() {}'),'fn noop() {}');
});

test('one canonical quadrature returns RGB with the same loop and ray-query counts',()=>{
  const before=current.createRayAtmosphereWGSL({pointDiffuseSky:true}),after=ray.createRayAtmosphereWGSL({pointDiffuseSky:true});
  assert.equal((after.match(/struct AtmosphereTransport/g)||[]).length,1);
  for(const pattern of [/for \(/g,/intersectGravityBody\(/g,/opticalDepthToSun\(/g,/exp\(/g])
    assert.equal((after.match(pattern)||[]).length,(before.match(pattern)||[]).length,String(pattern));
  assert.doesNotMatch(after,/dot\(transView/);
  assert.match(after,/return AtmosphereTransport\(scatter, transView\)/);
  assert.match(after,/integrateAtmosphereSegmentAt\(origin: vec3f[^{]+-> AtmosphereTransport/);
  assert.equal(policy.transform(after),after);
  assert.throws(()=>policy.transform(before.replace('return vec4f(scatter, alpha);','return vec4f(0.0);')),/contract changed/);
});

test('sky, finite surfaces and path transport consume component-wise transmission',()=>{
  assert.match(ray.createRaySkyWGSL({pointDiffuseSky:true}),/stars \* atmosphere.transmission \+ atmosphere.scatter/);
  assert.match(ray.createRaySkyWGSL({pointDiffuseSky:true}),/integrateAtmosphereSegmentAt\(origin, rd, -1.0, true\).scatter/);
  for(const factory of ['createRayProEffectsAtmosWGSL','createRayRenderWGSL'])
    assert.match(ray[factory](),/color \* atmosphereLayer.transmission \+ atmosphereLayer.scatter/);
  assert.match(ray.createRayShadingWGSL(),/sceneCol \* atm.transmission \+ atm.scatter/);
  assert.match(ray.createRayShadingWGSL(),/pathDist < 50.0/);
  assert.match(ray.createRayRenderWGSL(),/!waterContains\(camPos\)/);
});

const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate'+(process.platform==='win32'?'.exe':''),import.meta.url));
test('complete existing dry/wet pass modules and cooperative compositor type-check without new bindings',
  {skip:existsSync(validator)?false:'Existing Naga validator unavailable'},()=>{
    for(const primaryWater of [false,true])for(const pass of ['monolithic','direct','glass','specular','glossy','indirect','atmosphere']) {
      const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater,clouds:false};
      const before=h.manifest.buildRayPassWGSL(current,pass,params),after=h.manifest.buildRayPassWGSL(ray,pass,params);
      assert.deepEqual(after.match(/@group\([^\n]+/g),before.match(/@group\([^\n]+/g));
      const checked=spawnSync(validator,[],{input:after,encoding:'utf8',timeout:30000});
      assert.equal(checked.status,0,pass+'/'+primaryWater+'\n'+checked.stderr);
    }
    const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cooperativeAtmosphere:true,clouds:false};
    const source=h.manifest.buildRayPassWGSL(ray,'atmosphere',params);
    assert.equal((source.match(/struct AtmosphereTransport/g)||[]).length,1);
    assert.match(source,/color = AtmosphereTransport\(scatter, transView\)/);
    assert.match(source,/atmosphereLayer: AtmosphereTransport/);
    assert.doesNotMatch(source,/fn integrateAtmosphereSegment\(/);
    assert.match(source,/textureStore\(fxColor, pixel, vec4f\(color, 1.0\)\)/);
    const checked=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000});
    assert.equal(checked.status,0,checked.stderr);
  });

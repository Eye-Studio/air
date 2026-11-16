import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {installPointPairV3FastPathRhi} from '../tools/helpers/point-pair-v3-fast-path-rhi.mjs';
test('actual frozen manifest injection changes only reachable pair sources and preserves layout metadata',async()=>{
  const h=await loadRayTransport('direct'),original=h.window.EngineRayPassManifest;
  const ray=original.createRuntimeRaySourceProvider(h.ray),params={maxSpheres:32,worldGeometry:true,
    globalRelief:true,primaryWater:false,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'};
  const expected=original.buildDirectTransportWGSL(ray,params);
  const hook=installPointPairV3FastPathRhi(h.window),actual=h.window.EngineRayPassManifest.buildDirectTransportWGSL(ray,params);
  assert.ok(Object.isFrozen(h.window.EngineRayPassManifest));assert.deepEqual(actual.manifest,expected.manifest);
  let changed=0;
  for(const[file,source]of Object.entries(expected.files)){
    if(source.includes('fn globalReliefTraceSample(')){assert.match(actual.files[file],/pointPairV3FastPath:/);changed++;}
    else assert.equal(actual.files[file],source);
  }
  assert.ok(changed>0);assert.equal(hook.snapshot().changedSources,changed);
  const legacy={...params,reliefSourceCapability:'single-point-v3'};
  const legacyActual=h.window.EngineRayPassManifest.buildDirectTransportWGSL(ray,legacy);
  const legacyExpected=original.buildDirectTransportWGSL(ray,legacy);
  for(const[file,source]of Object.entries(legacyExpected.files))assert.equal(legacyActual.files[file],source);
  assert.equal(JSON.stringify(legacyActual.manifest),JSON.stringify(legacyExpected.manifest));
  const stale=h.window.EngineRayPassManifest;hook.restore();assert.strictEqual(h.window.EngineRayPassManifest,original);
  assert.throws(()=>stale.buildDirectTransportWGSL(ray,params),/Restored/);hook.restore();
});

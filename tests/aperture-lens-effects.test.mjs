import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createLensStateEffect } from '../shaders/webgpu/aperture-lens-effects.mjs';

const h = await loadRayTransport('glass');
const range = h.window.EngineDirectTransportBuilder.functionRange;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  primarySkyDeferred: false, cloudTransport: false, lineLighting: false };
const build = (id, p = params) => h.manifest.buildRayPassWGSL(h.ray, id, p);
const adapt = (id, p = params, source = build(id, p)) => createLensStateEffect({ h, source, params: p, entryPoint: id + 'Main' });

for (const id of ['indirect', 'specular']) test(`${id} isolated transform initializes stored state after bounds, before camera legs`, () => {
  // Synthetic closure only: actual raw closures below must reject the additional
  // texture-gradient camera consumer, not silently authorize it.
  const common = h.ray.createRayProGBufferCommonWGSL();
  const base = range(common, 'proCameraRay').text + '\n' + range(common, 'proCameraPos').text + `
struct U { camPosFov:vec4f }
var<private> u:U;
fn uCamPos() -> vec3f { return u.camPosFov.xyz; }
fn uCamForward()->vec3f{return vec3f(0,0,1);}
fn uCamRight()->vec3f{return vec3f(1,0,0);}
fn uCamUp()->vec3f{return vec3f(0,1,0);}
fn uFov()->f32{return 60.0;}
fn uAperture()->f32{return 1.0;}
fn uFocusDist()->f32{return 4.0;}
fn uResolution()->vec2f{return vec2f(16,16);}
@group(1) @binding(3) var gbufHit3:texture_storage_2d<rgba16float,read>;
@group(1) @binding(4) var result:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn ${id}Main(@builtin(global_invocation_id) gid:vec3u){
  let pixel = vec2i(gid.xy);
  let dims = textureDimensions(gbufHit3);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = vec2f(0.0);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  textureStore(result,pixel,vec4f(camPos+rd,1));
}`;
  const local = { ...h, manifest: { buildRayPassWGSL: () => base } };
  const code = createLensStateEffect({ h: local, source: base, params, entryPoint: id + 'Main' });
  const entry = range(code, id + 'Main').text;
  assert.equal(local.manifest.buildRayPassWGSL(), base);
  assert.equal(range(code, 'uCamPos').text, range(base, 'uCamPos').text);
  assert.equal(range(code, 'proCameraRay').text, range(base, 'proCameraRay').text);
  const bounds = entry.indexOf('if (u32(pixel.x) >= dims.x');
  const load = entry.indexOf('let storedLens = textureLoad');
  const assign = entry.indexOf('apertureStateLens = storedLens;');
  assert.ok(bounds < load && load < assign && assign < entry.indexOf('let camPos = apertureStateCameraPos()'));
  assert.match(entry, /proCameraRay\(baseUv, apertureStateLens, apertureStateOpticalOn\(\)\)/);
  assert.match(entry, /!all\(storedLens >= vec2f\(-1.0\)\)/);
  assert.match(entry, /dot\(storedLens, storedLens\) > 1.0/);
  assert.match(entry, /any\(maskSize != expectedMask\)/);
  assert.match(entry, /textureLoad\(apertureStateDemand, vec2i\(gid.xy \/ 8u\), 0\)\.r & 1u\) == 0u/);
  assert.match(entry, /gid\.z != 0u/);
  assert.match(code, /@group\(2\) @binding\(0\) var<uniform> apertureStateSequence: vec4u/);
  assert.match(code, /@group\(2\) @binding\(1\) var apertureStateDemand: texture_2d<u32>/);
  assert.doesNotMatch(code, /aperturePixelLensAt|workgroupBarrier|var<workgroup>/);
  const commonOrigin = range(h.ray.createRayProGBufferCommonWGSL(), 'proCameraPos').text;
  assert.equal(range(code, 'apertureStateOrigin').text.replace('fn apertureStateOrigin(', 'fn proCameraPos('), commonOrigin);
  for (const match of h.window.EngineWgslModuleSelector.maskStageComments(base).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if ([id + 'Main', 'proCameraPos', 'integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
      'getSkyColorInternal', 'getPrimarySkyColorFromProMiss'].includes(match[1])) continue;
    assert.equal(range(code, match[1]).text, range(base, match[1]).text, match[1]);
  }
});

test('strict admission rejects wet, deferred, staged, namespace and source drift', () => {
  for (const p of [undefined, { ...params, primaryWater: true }, { ...params, primarySkyDeferred: true }])
    assert.throws(() => createLensStateEffect({ h, source: build('indirect'), entryPoint: 'indirectMain', params: p }), /dry/);
  for (const patch of [{ entryPoint: 'directMain' }, { group: 3 }, { source: build('indirect') + '\n// apertureState' },
    { source: build('indirect') + '\n@group(2) @binding(0) var<uniform> collision:vec4u;' },
    { source: build('indirect').replace('let camPos = uCamPos();', 'let camPos = vec3f(0.0);') }])
    assert.throws(() => createLensStateEffect({ h, source: build('indirect'), entryPoint: 'indirectMain', params, ...patch }));
});

test('actual Lab/world effects specialize only authorized legs and preserve nominal anchors', () => {
  for (const worldGeometry of [false, true]) for (const id of ['indirect', 'specular']) {
    const p = { ...params, worldGeometry }, base = build(id, p);
    const code = adapt(id, p, base);
    const differential = range(code, 'labSurfaceDifferentials').text;
    assert.match(differential, /let cameraRay = pos - apertureStateCameraPos\(\);/);
    assert.equal(differential.replace('let cameraRay = pos - apertureStateCameraPos();',
      'let cameraRay = pos - uCamPos();'), range(h.ray.createRayBoxMaterialsWGSL(), 'labSurfaceDifferentials').text);
    for (const name of ['uCamPos', 'proCameraRay']) assert.equal(range(code, name).text, range(base, name).text);
    if (worldGeometry) for (const name of ['intersectGravityBodyShellRange', 'heightAboveGravityBody',
      'globalReliefRadialAltitude', 'globalReliefDirection']) {
      if (new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(code))
        assert.equal(range(code, name).text, range(base, name).text);
    }
    assert.equal(build(id, p), base);
  }
});

test('texture differential canonical drift cannot authorize a new camera policy', () => {
  const base = build('indirect');
  const altered = { ...h, manifest: { ...h.manifest, buildRayPassWGSL: () => base },
    ray: { ...h.ray, createRayBoxMaterialsWGSL: () =>
    h.ray.createRayBoxMaterialsWGSL().replace('let distance = max(length(cameraRay), 0.0001);',
      'let distance = max(length(cameraRay), 0.01);') } };
  assert.throws(() => createLensStateEffect({ h: altered, source: base, params, entryPoint: 'indirectMain' }),
    /Canonical labSurfaceDifferentials changed/);
});

test('overview relief keeps only its audited nominal-origin reconstruction and rejects new camera uses', () => {
  const p = { ...params, worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' };
  const base = build('specular', p), code = adapt('specular', p, base);
  const body = range(base, 'intersectGlobalReliefDistance').text;
  assert.equal(range(code, 'intersectGlobalReliefDistance').text, body);
  assert.match(body, /normalize\(uCamPos\(\) - uBodyCenter\(\)\) \* \(R \+ uCameraHeight\(\)\) \+ ro - uCamPos\(\)/);
  const changed = body.replace('  let miss = -1.0;', '  let miss = -1.0;\n  let unauthorizedCamera = uCamPos();');
  assert.notEqual(changed, body);
  const altered = base.replace(body, changed), local = { ...h, manifest: { ...h.manifest, buildRayPassWGSL: () => altered } };
  assert.throws(() => createLensStateEffect({ h: local, source: altered, params: p, entryPoint: 'specularMain' }),
    /Unaudited relief origin reconstruction/);
});

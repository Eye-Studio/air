import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createTiledAperturePrimary } from '../shaders/webgpu/aperture-primary-tile.mjs';
import { createOpticalMotionPrimary } from '../shaders/webgpu/optical-primary-motion.mjs';
import { packOpticalMotionFrame, OPTICAL_MOTION_FLAGS } from '../engine/render/optical-motion-frame.mjs';
import { CHARACTER_PREVIOUS_GEOMETRY_ABI as abi } from '../engine/character/previous-geometry.mjs';

const ordinary = await loadRayTransport('glass');
const h = withApertureLensState(withCharacterBvhVisibility(ordinary));
const range = h.builder.functionRange;
const base = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
  cloudTransport: false, lineLighting: false };

for (const [label, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${label} generated primary keeps original outputs and nearest provenance with independent motion plane`, () => {
    const params = { ...base, ...extra }, before = createTiledAperturePrimary({ h, params });
    const code = createOpticalMotionPrimary({ h, params });
    assert.equal(createTiledAperturePrimary({ h, params }), before);
    assert.match(code, /@group\(3\) @binding\(2\) var<storage,read> opticalPreviousGeometry:array<u32>/);
    assert.match(code, /@group\(1\) @binding\(4\) var opticalMotionOut:texture_storage_2d<rgba16float,write>/);
    assert.match(code, /@group\(3\) @binding\(1\) var<uniform> opticalMotionFrame:vec4u/);
    assert.match(code, /@group\(3\) @binding\(0\) var<uniform> qaAperturePrimaryTile: vec4u/);
    if (label === 'overview') {
      const relief = /@group\(0\)\s*@binding\(18\)[^;]*;/g;
      assert.deepEqual(code.match(relief), before.match(relief));
      assert.ok(code.match(relief)?.some(declaration => declaration.includes('globalRelief')));
    }
    const trace = range(code, 'traceCharacter').text, oldTrace = range(before, 'traceCharacter').text;
    const init = '  opticalPreviousCharacter = vec4f(0.0);\n';
    const record = '\n  opticalPreviousCharacter = opticalPreviousPoint(u32(i), triHit.yz);';
    assert.equal(trace.replace(init, '').replace(record, ''), oldTrace);
    assert.ok(trace.indexOf('qaCharacterNearest(') < trace.indexOf('opticalPreviousPoint(u32(i), triHit.yz)'));
    assert.ok(trace.indexOf('opticalPreviousPoint(u32(i), triHit.yz)') < trace.indexOf('applyCharacterNormal('));
    const entry = range(code, 'apertureVisibilityMain').text, oldEntry = range(before, 'apertureVisibilityMain').text;
    const publish = '\n  textureStore(opticalMotionOut, pixel, opticalMotionForHit(pixel, stateHit, origin, direction));';
    assert.equal(entry.replace(publish, ''), oldEntry);
    assert.ok(entry.indexOf('storePrimaryHit(pixel, stateHit)') < entry.indexOf('textureStore(opticalMotionOut'));
    for (const match of before.matchAll(/\bfn\s+(\w+)\s*\(/g)) if (!['traceCharacter', 'apertureVisibilityMain'].includes(match[1]))
      assert.equal(range(code, match[1]).text, range(before, match[1]).text, match[1]);
    const motion = range(code, 'opticalMotionForHit').text;
    assert.doesNotMatch(motion, /textureLoad\(gbufHit2|hit\.roughness|hit\.emission|proCameraRay|proCameraPos/);
    assert.match(motion, /let current=ro\+rd\*hit.t/);
    assert.match(motion, /currentUv=motionProjectToUv\(current,uCamPos\(\)/);
    assert.match(motion, /previousUv=motionProjectToUv\(previous,motionPrevCamPos\(\)/);
    assert.match(motion, /let velocity=\(currentUv-previousUv\)\*uResolution\(\)/);
    assert.doesNotMatch(motion, /let velocity=.*pixel/);
    assert.match(motion, /vec4f\(0.0,0.0,0.0,1.0\)/);
    assert.match(motion, /return vec4f\(velocity,1.0,select\(0.0,1.0,outside\)\)/);
    assert.match(motion, /dot\(current-uCamPos\(\),uCamForward\(\)\)>0.01/);
    assert.match(motion, /dot\(previous-motionPrevCamPos\(\),motionPrevForward\(\)\)>0.01/);
    assert.match(motion, /dot\(rd,uCamForward\(\)\)>0.01/);
    assert.match(motion, /dot\(rd,motionPrevForward\(\)\)>0.01/);
    assert.ok(motion.indexOf('dot(current-uCamPos()') < motion.indexOf('currentUv=motionProjectToUv(current'));
    assert.doesNotMatch(motion, /currentUv.x\s*<\s*-5|previousUv.x\s*<\s*-5/);
  });

test('previous-geometry bounds, topology, generations and finite guards precede dependent reads', () => {
  const code = createOpticalMotionPrimary({ h, params: base });
  const enabled = range(code, 'opticalMotionEnabled').text, previous = range(code, 'opticalPreviousPoint').text;
  assert.match(enabled, /opticalMotionFrame.x>0u/); assert.match(enabled, /opticalMotionFrame.x-1u==opticalMotionFrame.y/);
  assert.match(enabled, /motionCorrespondenceValid\(\)/);
  assert.ok(previous.indexOf(`size<${abi.headerWords}u`) < previous.indexOf('opticalPreviousGeometry[0]'));
  assert.ok(previous.includes(`opticalPreviousGeometry[0]!=${abi.magic}u`));
  assert.ok(previous.includes(`opticalPreviousGeometry[1]!=${abi.version}u`));
  assert.match(previous, /opticalPreviousGeometry\[7\]!=opticalMotionFrame.y/);
  assert.match(previous, /opticalPreviousGeometry\[8\]!=opticalMotionFrame.z/);
  assert.ok(previous.includes(`vertices>${abi.maxVertices}u`)); assert.ok(previous.includes(`triangles>${abi.maxTriangles}u`));
  assert.match(previous, /triangle>=triangles/);
  assert.ok(previous.indexOf('total>size') < previous.indexOf('let ids='));
  assert.ok(previous.indexOf('any(ids>=vec3u(vertices))') < previous.indexOf('let at=positions+ids[i]*3u'));
  assert.match(previous, /!all\(bary>=vec2f\(0.0\)\)/); assert.match(previous, /bary.x\+bary.y>1.000001/);
  assert.match(previous, /!all\(abs\(p\[i\]\)<=vec3f\(1e30\)\)/);
});

test('policy packet has strict integer/boolean fields, consecutive epochs and full uint32 topology', () => {
  assert.deepEqual(OPTICAL_MOTION_FLAGS, { ENABLED: 1, STATIC_WORLD: 2, SPHERES: 4 }); assert.ok(Object.isFrozen(OPTICAL_MOTION_FLAGS));
  const options = { currentGeneration: 9, previousGeneration: 8, topologyId: 0xffffffff,
    enabled: true, staticWorld: true, spheres: true }, before = { ...options };
  const packet = packOpticalMotionFrame(options); assert.ok(packet instanceof Uint32Array);
  assert.equal(packet.byteLength, 16); assert.deepEqual([...packet], [9, 8, 0xffffffff, 7]); assert.deepEqual(options, before);
  const fresh = packOpticalMotionFrame(options); assert.notEqual(fresh.buffer, packet.buffer); packet.fill(0);
  assert.deepEqual([...fresh], [9, 8, 0xffffffff, 7]);
  assert.deepEqual([...packOpticalMotionFrame({ currentGeneration: 0, previousGeneration: 42, topologyId: 0 })], [0, 42, 0, 0]);
  assert.equal(packOpticalMotionFrame({ currentGeneration: 0xfffffffe, previousGeneration: 0xfffffffd, topologyId: 0, enabled: true })[0], 0xfffffffe);
  for (const field of ['currentGeneration', 'previousGeneration']) for (const value of [-1, .5, NaN, Infinity, 0xffffffff, '9', undefined])
    assert.throws(() => packOpticalMotionFrame({ ...options, [field]: value }));
  for (const topologyId of [-1, .5, NaN, Infinity, 2 ** 32, '1', undefined])
    assert.throws(() => packOpticalMotionFrame({ ...options, topologyId }));
  for (const field of ['enabled', 'staticWorld', 'spheres']) for (const value of [0, 1, null, 'true', {}])
    assert.throws(() => packOpticalMotionFrame({ ...options, [field]: value }));
  for (const patch of [{ currentGeneration: 0, previousGeneration: 0 }, { previousGeneration: 7 }, { previousGeneration: 9 }])
    assert.throws(() => packOpticalMotionFrame({ ...options, ...patch }), /Consecutive/);
});

test('missing BVH, nearest-source drift and namespace/binding collisions fail closed without changing ordinary host', () => {
  const old = ordinary.ray.createRayCharacterWGSL();
  assert.throws(() => createOpticalMotionPrimary({ h: ordinary, params: base }), /Full-mesh/);
  for (const patch of [source => source.replace('  let i = i32(triHit.w);', '  let i = 0;'),
    source => source + '\n// opticalMotion collision']) {
    const local = { ...h, ray: { ...h.ray, createRayCharacterWGSL: () => patch(h.ray.createRayCharacterWGSL()) } };
    assert.throws(() => createOpticalMotionPrimary({ h: local, params: base }));
  }
  const collision = { ...h, ray: { ...h.ray, createRayHeaderWGSL: (...args) =>
    h.ray.createRayHeaderWGSL(...args) + '\n@group(3) @binding(2) var<storage,read> occupied:array<u32>;\n' } };
  assert.throws(() => createOpticalMotionPrimary({ h: collision, params: base }));
  assert.equal(ordinary.ray.createRayCharacterWGSL(), old);
  assert.equal(ordinary.window.EngineShaderChunks.webgpuRay, ordinary.ray);
});

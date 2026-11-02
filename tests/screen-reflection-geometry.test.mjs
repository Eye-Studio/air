import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { candidateProjector, primaryPoint, dot, sub } from './helpers/screen-reflection-oracle.mjs';
import { createScreenReflectionGeometryWGSL, applyScreenReflectionGeometry } from '../shaders/webgpu/screen-reflection-geometry.mjs';

const h = await loadRayTransport('specular');
const range = h.window.EngineWgslModuleSelector.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false };
const build = p => h.manifest.buildSpecularTransportWGSL(h.ray, p);
const expand = 'specular-expand.wgsl';
const helper = createScreenReflectionGeometryWGSL();
const fn = (s, n) => range(s, n).text;

test('default/false preserve bytes and ABI; only Expand changes across lighting and fusion banks', () => {
  for (const lineLighting of [false, true]) for (const pointSampleFusion of [false, true]) {
    const p = { ...params, lineLighting, pointSampleFusion,
      reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
      solarParentDirectionalBounds: true };
    const original = build(p), off = build({ ...p, screenReflectionGeometry: false });
    const on = build({ ...p, screenReflectionGeometry: true });
    assert.deepEqual(off, original);
    assert.deepEqual(on.manifest, original.manifest);
    assert.deepEqual(Object.keys(on.files), Object.keys(original.files));
    for (const [file, code] of Object.entries(original.files)) {
      if (file !== expand) assert.equal(on.files[file], code, file);
      else {
        assert.notEqual(on.files[file], code);
        assert.doesNotMatch(code, /fn screenReflectionGeometry\(/);
        for (const name of ['proScreenUv', 'proCameraRay', 'loadPrimaryHit', 'traceScene'])
          assert.match(on.files[file], new RegExp(`fn ${name}\\(`), name + ' survives pruning');
        assert.match(fn(on.files[file], 'specularMain'), /traceSceneHybridReflection\(base.reflOrigin, base.reflDir\)/);
      }
    }
  }
});

test('unsupported wet/cloud/non-world/non-relief and nonboolean capabilities reject', () => {
  for (const patch of [{ primaryWater: true }, { cloudTransport: true }, { worldGeometry: false },
    { globalRelief: false }, { primaryWater: undefined }, { cloudTransport: undefined }]) {
    assert.throws(() => build({ ...params, ...patch, screenReflectionGeometry: true }), /clear dry world relief/);
    assert.deepEqual(build({ ...params, ...patch }), build({ ...params, ...patch, screenReflectionGeometry: false }));
  }
  for (const value of [null, 0, 1, 'true', {}])
    assert.throws(() => build({ ...params, screenReflectionGeometry: value }), /boolean/);
  const api = h.window.EngineScreenReflectionGeometry;
  try {
    delete h.window.EngineScreenReflectionGeometry;
    assert.deepEqual(build(params), build({ ...params, screenReflectionGeometry: false }));
    assert.throws(() => build({ ...params, screenReflectionGeometry: true }), /generator missing/);
  } finally { h.window.EngineScreenReflectionGeometry = api; }
});

test('transform rejects repeated application, callsite drift, duplicate trace and non-Expand stages', () => {
  const graph = build(params), source = graph.files[expand];
  const changed = applyScreenReflectionGeometry(source, range);
  assert.throws(() => applyScreenReflectionGeometry(changed, range));
  const call = '  let h2 = traceScene(base.reflOrigin, base.reflDir);';
  assert.ok(source.includes(call));
  for (const drift of [source.replace(call, call.replace('base.reflDir', '-base.reflDir')),
    source.replace(call, call + '\n' + call), source.replaceAll('SpecularCompactPixel', 'OtherPixel')])
    assert.throws(() => applyScreenReflectionGeometry(drift, range));
  for (const [file, code] of Object.entries(graph.files)) if (file !== expand)
    assert.throws(() => applyScreenReflectionGeometry(code, range), file);
  assert.throws(() => applyScreenReflectionGeometry(build({ ...params, primaryWater: true }).files[expand], range));
  assert.throws(() => applyScreenReflectionGeometry(null, range));
  assert.throws(() => applyScreenReflectionGeometry(source, null));
});

test('actual compute projection round trips stereo, both jitter signs, roll, FOV and rebases', () => {
  const project = candidateProjector(helper);
  const common = h.ray.createRayProGBufferCommonWGSL();
  assert.match(fn(common, 'proScreenUv'), /baseUv.y = -baseUv.y;/);
  assert.match(fn(helper, 'screenReflectionDepth'), /let relative = point - uCamPos\(\);/);
  assert.match(fn(helper, 'screenReflectionDepth'), /dot\(relative, uCamForward\(\)\)/);
  let count = 0;
  for (const sign of [-1, 1]) for (const eye of [0, 847]) for (const fov of [35, 90, 120])
    for (const angle of [0, .7]) for (const coverage of [[0, 0], [-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]])
      for (const rebase of [0, 1e9]) {
        const c = { width: 847, height: 777, eye, sign, fov, coverage,
          origin: [rebase, -rebase, rebase], forward: [0, 0, 1],
          right: [Math.cos(angle), Math.sin(angle), 0], up: [-Math.sin(angle), Math.cos(angle), 0] };
        for (const pixel of [[eye + 1, 1], [eye + 423, 388], [eye + 844, 774]]) {
          const frag = project(c, primaryPoint(c, pixel, 1000));
          frag.forEach((x, i) => assert.ok(Math.abs(x - pixel[i] - .5) < 1e-5, JSON.stringify({ c, pixel, frag })));
          count++;
        }
        assert.equal(project(c, c.origin.map((x, i) => x - c.forward[i])), null);
      }
  assert.equal(count, 720);
  const c = { width: 847, height: 777, eye: 847, sign: 1, fov: 90, coverage: [.25, -.25],
    origin: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] };
  const pixel = [1000, 120], point = primaryPoint(c, pixel, 100);
  const wrongFlip = candidateProjector(helper.replace('vec2f(projected.x, -projected.y)', 'vec2f(projected.x, projected.y)'));
  assert.ok(Math.abs(wrongFlip(c, point)[1] - pixel[1] - .5) > 100, 'wrong native-style compute flip must fail');
  assert.ok(Math.abs(project({ ...c, sign: -1 }, point)[1] - pixel[1] - .5) > .4, 'jitter sign is independently observable');
});

test('fail-closed source guards and secondary distance retain world fallback, never primary lighting', () => {
  const depth = fn(helper, 'screenReflectionDepth'), geometry = fn(helper, 'screenReflectionGeometry');
  assert.match(depth, /uEyeOffsetX\(\), 0.0\) \+ vec2f\(1.5\)/);
  assert.match(depth, /any\(frag < lo\) \|\| any\(frag >= hi\)/);
  assert.match(depth, /any\(pixel < vec2i\(1\)\) \|\| any\(pixel >= dims - vec2i\(1\)\)/);
  assert.match(depth, /!\(depth > 0.0\) \|\| !\(depth < 1.0e12\)/);
  assert.match(fn(helper, 'screenReflectionGround'), /flags >= 0.99 && flags <= 1.01/);
  for (const guard of [/previous.gap < 0.0 && depth.gap >= 0.0/, /abs\(depth.depth - previous.depth\)/,
    /!screenReflectionGround\(neighbor\)/, /!\(dot\(normal, h.xyz\) >= 0.98\)/,
    /!\(denominator < -0.05\)/, /distance < lo - footprint/, /distance > hi \+ footprint/,
    /length\(point - \(origin \+ direction \* distance\)\) > footprint/]) assert.match(geometry, guard);
  assert.match(geometry, /proCameraRay\(proScreenUv\(sample.pixel, textureDimensions\(gbufHit0\)\), vec2f\(0.0\), 0.0\)/);
  assert.match(geometry, /let distance = dot\(point - origin, normal\) \/ denominator;/);
  assert.match(geometry, /hit.t = distance;/);
  assert.match(fn(helper, 'traceSceneHybridReflection'), /if \(screen.t > 0.0\) \{ return screen; \}\s*return traceScene\(origin, direction\);/);
  assert.doesNotMatch(helper, /litColor|fxTemp|characterScene|characterFocus|shadeHit|textureSample|@binding/);
  const normal = [0, 0, -1], point = [0, 0, 10], origin = [0, 0, 8], direction = [0, 0, 1];
  const secondaryT = dot(sub(point, origin), normal) / dot(direction, normal);
  assert.equal(secondaryT, 2);
  assert.notEqual(secondaryT, Math.hypot(...point), 'camera radial depth is not secondary t');
  // A secondary blocker can be hidden behind a different primary occluder.
  // Both worlds have the same primary depth at the candidate pixel, and the
  // added blocker is entirely within the foreground occluder's camera cone.
  const camera = [0, 0, 0], reflectionOrigin = [2, 0, 8];
  const reflected = [-Math.SQRT1_2, 0, Math.SQRT1_2];
  const blocker = [1, 0, 9], foreground = [.5, 0, 4.5];
  const sphereRoot = (o, d, center, radius) => {
    const p = sub(o, center), b = dot(p, d), discriminant = b * b - dot(p, p) + radius * radius;
    return discriminant < 0 ? Infinity : -b - Math.sqrt(discriminant);
  };
  const towardBlocker = blocker.map(x => x / Math.hypot(...blocker));
  const foregroundT = sphereRoot(camera, towardBlocker, foreground, .1);
  const primaryBlockerT = sphereRoot(camera, towardBlocker, blocker, .05);
  assert.ok(foregroundT > 0 && foregroundT < primaryBlockerT);
  assert.ok(Math.asin(.1 / Math.hypot(...foreground)) > Math.asin(.05 / Math.hypot(...blocker)));
  assert.equal(sphereRoot(camera, [0, 0, 1], foreground, .1), Infinity);
  assert.equal(sphereRoot(camera, [0, 0, 1], blocker, .05), Infinity);
  const hiddenT = sphereRoot(reflectionOrigin, reflected, blocker, .05);
  const visibleT = dot(sub(point, reflectionOrigin), normal) / dot(reflected, normal);
  assert.ok(hiddenT > 0 && hiddenT < visibleT);
  assert.equal(sphereRoot(reflectionOrigin, reflected, foreground, .1), Infinity,
    'the primary occluder does not intersect the secondary ray');
});

test('actual generated opt-in graph validates through Naga including final fusion', t => {
  const exe = process.env.AIR_WGSL_VALIDATE;
  if (!exe || !existsSync(exe)) { t.skip('Set AIR_WGSL_VALIDATE to an existing Naga validator'); return; }
  for (const pointSampleFusion of [false, true]) {
    const graph = build({ ...params, screenReflectionGeometry: true, pointSampleFusion,
      reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true, solarParentDirectionalBounds: true });
    for (const [file, code] of Object.entries(graph.files)) {
      const result = spawnSync(exe, [], { input: code, encoding: 'utf8', timeout: 30000 });
      assert.equal(result.status, 0, `${pointSampleFusion}/${file}: ${result.error || ''}${result.stdout}${result.stderr}`);
    }
  }
});

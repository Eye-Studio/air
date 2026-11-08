import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';

// Offline replay of the rejected implementation, not a shipping factory import.
const archive = await createOpticalEvidenceReader(new URL('../docs/evidence/dof-radiance-reuse-rejected-20261108/downward/', import.meta.url));
const archivedSource = await archive.readArtifact('source-shaders__webgpu__aperture-radiance-reuse.mjs.txt');
const { createApertureRadianceReuseWGSL } = await import('data:text/javascript;base64,' + archivedSource.toString('base64'));

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
const source = createApertureRadianceReuseWGSL({ h, params }), range = h.builder.functionRange;

test('selected source has only camera uniform plus twelve sampled textures/two storage outputs', () => {
  const bindings = [...source.matchAll(/@group\s*\(\s*(\d+)\s*\)\s*@binding\s*\(\s*(\d+)\s*\)/g)].map(m => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(bindings.filter(([g]) => g === 0), [[0, 0]]);
  assert.deepEqual(bindings.filter(([g]) => g === 1).map(([, b]) => b).sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i));
  assert.equal((source.match(/var reuse\w+:texture_2d<f32>/g) ?? []).length, 12);
  assert.match(source, /reuseCachedHdr:texture_storage_2d<rgba16float,write>/);
  assert.match(source, /reuseMissMask:texture_storage_2d<r32uint,write>/);
  assert.doesNotMatch(source, /fn traceScene|fn traceCharacter|var<storage|var<private>|@group\(2\)/);
});

test('canonical camera/UV/metadata functions are retained literally with no original bank mutation', () => {
  const common = h.ray.createRayProGBufferCommonWGSL();
  for (const name of ['proCameraRay', 'proCameraPos', 'proScreenUv', 'packAtmosphereDistance'])
    assert.equal(range(source, name).text, range(common, name).text);
  const before = h.manifest.buildRayPassWGSL(h.ray, 'apertureVisibility', params);
  assert.equal(createApertureRadianceReuseWGSL({ h, params }), source);
  assert.equal(h.manifest.buildRayPassWGSL(h.ray, 'apertureVisibility', params), before);
  assert.doesNotMatch(common, /reuseTryCache|apertureRadianceReuseMain/);
});

test('every lane reaches both barriers; each active reject ORs one tile bit and writes deterministic placeholder', () => {
  const entry = range(source, 'apertureRadianceReuseMain').text;
  assert.equal((entry.match(/workgroupBarrier\(\)/g) ?? []).length, 2);
  assert.doesNotMatch(entry, /\breturn\b/);
  assert.ok(entry.indexOf('atomicStore(&reuseRejected,0u)') < entry.indexOf('workgroupBarrier()'));
  assert.match(entry, /let reuseActive=gid\.z==0u&&all\(gid\.xy<size\)/);
  assert.match(entry, /if\(!accepted\)\{atomicOr\(&reuseRejected,1u\);rgb=vec3f\(0\.0\);\}/);
  assert.match(entry, /if\(!reuseFinite\(depth\)\)\{depth=-1\.0;\}/);
  assert.match(entry, /vec4f\(rgb,packAtmosphereDistance\(depth\)\)/);
  assert.ok(entry.lastIndexOf('workgroupBarrier()') < entry.indexOf('textureStore(reuseMissMask'));
  assert.match(entry, /lane==0u&&group\.z==0u&&all\(group\.xy<textureDimensions\(reuseMissMask\)\)/);
  assert.match(entry, /textureDimensions\(reuseMissMask\)==\(size\+7u\)\/8u/);
});

test('four source taps validate identity/normal/world point/material before bilinear accumulation; BG only follows main failure', () => {
  const fn = range(source, 'reuseTryCache').text, entry = range(source, 'apertureRadianceReuseMain').text;
  assert.match(fn, /for\(var i=0u;i<4u;i\+\+\)/);
  assert.match(fn, /tag\.z!=identity\.z\|\|tag\.w!=identity\.w/);
  assert.match(fn, /any\(abs\(surface-material\)>vec4f\(0\.08\)\)/);
  assert.match(fn, /abs\(tag\.x-identity\.x\)>0\.08/);
  assert.match(fn, /reusePlaneCompatible\(cachedPoint,world,uCamPos\(\),cachedNormal,normal,nominalRay,tolerance\)/);
  const plane = range(source, 'reusePlaneCompatible').text;
  assert.match(plane, /dot\(cachedNormal,actualNormal\)>=0\.98/);
  assert.match(plane, /abs\(residual\)<=tolerance/);
  assert.doesNotMatch(fn, /distance\(cachedPoint,world\)/);
  assert.ok(fn.indexOf('q>=vec2f(size)-vec2f(1.0)') < fn.indexOf('vec2i(floor(q))'));
  assert.ok(fn.indexOf('!reuseFinite3(color)') < fn.indexOf('rgb+=color*weight'));
  assert.match(entry, /if\(!result\.valid\)\{result=reuseTryCache\(reuseBg0/);
  assert.match(entry, /max\(0\.01,nominalDistance\*scale\/uResolution\(\)\.y\*1\.5\)/);
  assert.match(entry, /u\.orbitalDetail\.w==0\.0&&uEyeOffsetX\(\)==0\.0/);
  assert.match(entry, /proCameraPos\(uv,lens,on\)\+proCameraRay\(uv,lens,on\)\*depth/);
});

test('actual scalar plane guard admits tangential grazing-floor offsets but rejects depth layers, curved normals and behind-camera planes', () => {
  const fn = range(source, 'reusePlaneCompatible').text;
  const body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const')
    .replace('cachedPoint-world', 'subtract(cachedPoint,world)')
    .replace('cachedPoint-camera', 'subtract(cachedPoint,camera)');
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const subtract = (a, b) => a.map((v, i) => v - b[i]);
  const compatible = new Function('dot', 'subtract', 'reuseFinite', 'abs',
    `return (cachedPoint,world,camera,cachedNormal,actualNormal,nominalRay,tolerance)=>{${body}}`)(
    dot, subtract, Number.isFinite, Math.abs);
  const world = [0, 0, 100], camera = [0, 2, 0], normal = [0, 1, 0];
  const delta = subtract(world, camera), length = Math.hypot(...delta), ray = delta.map(v => v / length);
  const cached = [0, 0, 50];
  assert.ok(Math.hypot(...subtract(cached, world)) > .01);
  assert.equal(compatible(cached, world, camera, normal, normal, ray, .01), true);
  assert.equal(compatible([0, .2, 50], world, camera, normal, normal, ray, .01), false, 'parallel plane exceeds residual tolerance');
  assert.equal(compatible(cached, world, camera, normal, [0, 0, 1], ray, .01), false, 'curved/edge normals mismatch');
  assert.equal(compatible([0, 4, 50], [0, 4, 100], camera, normal, normal, ray, .01), false, 'plane intersection behind nominal camera');
  assert.equal(compatible(cached, world, camera, normal, normal, [Math.sqrt(1 - 1e-8), -.0001, 0], .01), false, 'too grazing');
  assert.equal(compatible(cached, world, camera, normal, normal, [1, 0, 0], .01), false, 'parallel ray');
});

test('actual scalar identity helper rejects fractional flags/IDs, nonfinite fields and glossy roughness', () => {
  const fn = range(source, 'reuseIdentity').text, body = fn.slice(fn.indexOf('{') + 1, -1);
  const valid = new Function('reuseFinite4', 'floor', `return v=>{${body}}`)(
    v => [v.x, v.y, v.z, v.w].every(Number.isFinite), Math.floor);
  const value = (x = .8, z = 2, w = -1, y = 0) => ({ x, y, z, w });
  assert.equal(valid(value()), true); assert.equal(valid(value(.65, 0, 3)), true);
  for (const v of [value(.64), value(1.1), value(.8, 2.1), value(.8, 2, 1.5), value(.8, -1), value(.8, 65505), value(.8, 2, -2), value(.8, 2, -1, NaN)])
    assert.equal(valid(v), false);
});

test('exact center fast path copies matching main RGB before approximate material gates without filtering', () => {
  const entry = range(source, 'apertureRadianceReuseMain').text;
  const center = entry.indexOf('if(all(lens==vec2f(0.0)))');
  const approximate = entry.indexOf('if(!accepted&&reuseIdentity(identity)&&material.w<=0.8)');
  assert.ok(center >= 0 && approximate > center);
  const block = entry.slice(center, approximate);
  for (const [cached, actual] of [['center0', 'hit'], ['center1', 'material'], ['center2', 'identity']])
    assert.ok(block.includes(`all(bitcast<vec4u>(${cached})==bitcast<vec4u>(${actual}))`));
  assert.match(block, /reuseFinite3\(centerRgb\)/);
  assert.match(block, /accepted=true;rgb=centerRgb/);
  assert.doesNotMatch(block, /reuseTryCache|weight|mix\(/);
  const fn = range(source, 'reuseCenterIdentity').text;
  const valid = new Function('reuseFinite4', 'floor', `return v=>{${fn.slice(fn.indexOf('{') + 1, -1)}}`)(
    v => [v.x, v.y, v.z, v.w].every(Number.isFinite), Math.floor);
  assert.equal(valid({ x: .04, y: 0, z: 2, w: -1 }), true, 'exact center needs no glossy approximation');
  assert.equal(valid({ x: NaN, y: 0, z: 2, w: -1 }), false);
  assert.doesNotMatch(source, /atomicAdd\(/, 'selection shim must restore emitted atomic OR');
});

test('dual-basis projection handles nonorthogonal normalized axes and preserves pixel-center/Y conventions', () => {
  const entry = range(source, 'apertureRadianceReuseMain').text;
  assert.match(entry, /dot\(r,cross\(up,f\)\)/);
  assert.match(entry, /vec3f\(dot\(delta,cross\(up,f\)\),dot\(delta,cross\(f,r\)\),dot\(delta,cross\(r,up\)\)\)\/determinant/);
  assert.match(entry, /vec2f\(coordinates\.x,-coordinates\.y\)/);
  assert.match(entry, /uResolution\(\)\*0\.5-vec2f\(0\.5\)/);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  for (const [r, up, f] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[1, 0, 0], [.6, .8, 0], [0, .6, .8]]]) {
    for (const [x, y] of [[0, 0], [23, 17], [511, 319]]) {
      const uv = [(x + .5 - 256) / 320, -(y + .5 - 160) / 320], scale = Math.tan(Math.PI / 6);
      const world = f.map((v, i) => 5 * (v + uv[0] * scale * r[i] + uv[1] * scale * up[i]));
      const determinant = dot(r, cross(up, f));
      const c = [cross(up, f), cross(f, r), cross(r, up)].map(axis => dot(world, axis) / determinant);
      const q = [c[0] / (c[2] * scale) * 320 + 256 - .5, -c[1] / (c[2] * scale) * 320 + 160 - .5];
      assert.ok(Math.abs(q[0] - x) < 1e-10 && Math.abs(q[1] - y) < 1e-10);
    }
  }
});

test('factory rejects unsupported profiles/prerequisites and helper namespace collisions', () => {
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred'])
    for (const value of [true, 0, null, undefined])
      assert.throws(() => createApertureRadianceReuseWGSL({ h, params: { ...params, [key]: value } }), /dry Lab/);
  for (const value of [null, undefined, 0, 1, 'true'])
    assert.throws(() => createApertureRadianceReuseWGSL({ h, params: { ...params, lineLighting: value } }), /dry Lab/);
  for (const key of ['characterVisibility', 'opticalLensStateABI'])
    assert.throws(() => createApertureRadianceReuseWGSL({ h: { ...h, [key]: null }, params }), /dry Lab/);
  const bad = { ...h, ray: { ...h.ray, createRayHeaderWGSL: (...args) => h.ray.createRayHeaderWGSL(...args) + '\n// reuseCollision' } };
  assert.throws(() => createApertureRadianceReuseWGSL({ h: bad, params }), /namespace/);
});

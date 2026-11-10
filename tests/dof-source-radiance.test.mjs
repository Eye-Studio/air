import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {restoreHistoricalOpticsSafety} from './helpers/optics-safety-source-revision.mjs';

const h = await loadRayTransport('specular');
const { ray, manifest, builder } = h;
const fn = (source, name) => builder.functionRange(source, name).text;
const hash = source => createHash('sha256').update(source).digest('hex');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, cloudTransport: false };
const build = (pass, more = {}) => manifest.buildRayPassWGSL(ray, pass, { ...params, ...more });
const body = text => text.slice(text.indexOf('{') + 1, text.lastIndexOf('}')).replace(/\blet\b/g, 'const');

test('retained D3D12 gate used exact current shader and completed twelve bounded controls', () => {
  const root = new URL('../docs/evidence/dof-source-radiance-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', root), 'utf8'));
  const source = build('outputRadiance', { primaryWater: true });
  assert.equal(report.sourceSha256, hash(source));
  assert.equal(readFileSync(new URL('outputRadiance.wgsl', root), 'utf8'), source);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.cases.length, 12);
  for (const name of ['underwater', 'above', 'disabled']) for (const variant of ['omitted', 'left-only', 'both', 'repeat']) {
    const receipt = report.cases.find(c => c.name === name && c.variant === variant);
    assert.equal(receipt?.passed, true);
    const bytes = readFileSync(new URL(receipt.file, root));
    assert.equal(hash(bytes), receipt.sha256); assert.equal(bytes.length, receipt.bytes);
  }
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
});

test('historical default factory and selected passes preserve pre-change pins through reviewed optics inverses', () => {
  assert.equal(hash(ray.createRayFinishToneWGSL()), 'be9f3c45545222905b8bcded92fe2c3326e25706f87385fe96ec567ff6729245');
  assert.equal(hash(ray.createRayFinishFastEntryWGSL()), 'e93f5b1e02d15f3f5d5b92155e382dd3bd346a5fa142af64030e3fa38171c042');
  for (const primaryWater of [false, true]) for (const [pass, pin] of [
    ['resolve', 'fac7ddef3dfd5a3c136badc057b1af7e07a43565cc6fbd4cf1015b006341a22c'],
    ['output', '1d991566ba3cf1d9625593c0196b1b5eadc78aa11b6592afbe8cfa3d1e9e32f2'],
    ['outputDof', 'b99fa5a7fbdac4a152dcb42dcb1e2ca19dffb7591977ee5b3380e2969ec6cd02'],
  ]) assert.equal(hash(restoreHistoricalOpticsSafety(build(pass, { primaryWater }))), pin, pass);
});

test('resolved factory changes only the source accessor and rejects coercion', () => {
  const original = ray.createRayFinishToneWGSL();
  const resolved = ray.createRayFinishToneWGSL({ resolvedRadiance: true });
  const oldFn = fn(original, 'proOutputRadiance'), newFn = fn(resolved, 'proOutputRadiance');
  assert.equal(newFn, 'fn proOutputRadiance(pixel: vec2i) -> vec3f {\n  return textureLoad(fxColor, pixel).rgb;\n}');
  assert.equal(resolved.replace(newFn, oldFn), original);
  assert.equal(ray.createRayFinishToneWGSL({ resolvedRadiance: false }), original);
  for (const resolvedRadiance of [null, 0, 1, 'true', [], {}])
    assert.throws(() => ray.createRayFinishToneWGSL({ resolvedRadiance }), /boolean/);
  // External chunk-option injection cannot change another role's internal policy.
  assert.equal(build('output', { finishToneOptions: { resolvedRadiance: true } }), build('output'));
});

test('correction is post-target selected with only Hit0, Hit2, input and output bindings', () => {
  const source = build('outputRadiance');
  const bindings = [...source.matchAll(/@group\(1\)\s*@binding\((\d+)\)/g)].map(m => Number(m[1])).sort((a, b) => a - b);
  assert.deepEqual(bindings, [0, 2, 5, 6]);
  assert.doesNotMatch(source, /\b(?:globalRelief|loadPrimaryHit|finishOptics|proOutputRadiance)\b/);
  const entry = fn(source, 'outputRadianceMain');
  assert.match(entry, /gid\.z != 0u \|\| gid\.x >= u32\(uResolution\(\)\.x\) \|\| gid\.y >= u32\(uResolution\(\)\.y\)/);
  assert.match(entry, /textureLoad\(gbufHit0, pixel\)\.w/);
  assert.match(entry, /proLateRasterFlag\(textureLoad\(gbufHit2, pixel\)\.b\)/);
  assert.match(entry, /vec4f\(color, original\.a\)/);
  assert.equal(fn(source, 'attenuateLateRasterCharacter'), fn(ray.createRayWaterWGSL(), 'attenuateLateRasterCharacter'));
});

test('generated source correction matches legacy per-source attenuation and preserves raw alpha', () => {
  const correction = fn(build('outputRadiance'), 'outputRadianceMain');
  const tail = correction.slice(correction.indexOf('  let original ='), correction.lastIndexOf('}'));
  const execute = new Function('pixel', 'textureLoad', 'fxColor', 'gbufHit0', 'gbufHit2', 'proLateRasterFlag',
    'attenuateLateRasterCharacter', 'uCamPos', 'textureStore', 'sceneOut', 'vec4f', tail.replace(/\blet\b/g, 'const'));
  const legacy = new Function('pixel', 'textureLoad', 'fxColor', 'loadPrimaryHit', 'gbufHit2', 'proLateRasterFlag',
    'attenuateLateRasterCharacter', 'uCamPos', body(fn(ray.createRayFinishToneWGSL(), 'proOutputRadiance')));
  const water = new Function('ro', 'distance', 'isCharacter', 'color', 'waterContains', 'waterAttenuation',
    body(fn(ray.createRayWaterWGSL(), 'attenuateLateRasterCharacter')));
  for (const underwater of [false, true]) for (const distance of [-1, 0, 2, 20]) for (const flags of [0, 2, 18, 80]) {
    const color = { rgb: 8, a: 0.375 }, depth = {}, material = {}, output = {};
    const load = texture => texture === color ? color : texture === depth ? { w: distance } : { b: flags };
    const late = value => Math.trunc((Math.trunc(value + 0.01)) / 16) % 2;
    const attenuate = (ro, d, tag, c) => water(ro, d, tag, c, () => underwater, d => Math.exp(-0.2 * d));
    let stored;
    execute(0, load, color, depth, material, late, attenuate, () => 0,
      (_, __, value) => { stored = value; }, output, (rgb, alpha) => [rgb, alpha]);
    const expected = legacy(0, load, color, () => ({ t: distance }), material, late, attenuate, () => 0);
    assert.deepEqual(stored, [expected, 0.375]);
    if (underwater && distance > 0 && late(flags)) assert.ok(stored[0] < 8);
    else assert.equal(stored[0], 8);
  }
});

test('resolved output preserves optics/history/focus and auxiliary passes stay out of default orders', () => {
  const legacy = build('output'), resolved = build('outputResolved');
  for (const name of ['outputMain', 'finishOptics', 'proStoreFocus', 'proHistoryEligibility'])
    assert.equal(fn(resolved, name), fn(legacy, name), name);
  assert.doesNotMatch(fn(resolved, 'proOutputRadiance'), /attenuateLateRasterCharacter|loadPrimaryHit/);
  for (const pass of ['outputRadiance', 'outputResolved']) {
    assert.ok(manifest.PRO_RENDER_AUXILIARY_ORDER.includes(pass));
    for (const order of [manifest.PRO_RENDER_PASS_ORDER, manifest.PRO_RENDER_CORE_ORDER, manifest.PRO_RENDER_OPTIONAL_ORDER])
      assert.ok(!order.includes(pass));
    assert.doesNotMatch(build(pass, { pruneStageFunctions: false }), /var<storage, read> globalRelief/);
  }
});

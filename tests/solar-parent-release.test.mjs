import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('specular');
const solar = 'specular-solar-lighting.wgsl';
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
const build = params => h.manifest.buildSpecularTransportWGSL(h.ray, params);
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('Solar retains the measured source except the explicit fixed-point loop exit', () => {
  const hashes = ['51cf5cc9c2101a68d395c1f82bdc67b8ec24c02d46e76640d2ce3fd22950565b',
    'eb35bd5a32fdc8a0417296fcb0bace1962891526902ea7b02ce2555dd9bebbdc'];
  for (const lineLighting of [false, true]) {
    const params = { ...base, lineLighting }, original = build(params);
    const changed = build({ ...params, solarParentDirectionalBounds: true });
    // Preserve the historical oracle: it did NOT measure the new loop exit.
    const exit = '    // A stalled relaxed step repeats this immutable state until budget MISS.\n'
      + '    if (!retryConservative && tNext == t) { return miss; }\n';
    assert.equal(changed.files[solar].split(exit).length, 2);
    assert.equal(createHash('sha256').update(changed.files[solar].replace(exit, '')).digest('hex'), hashes[Number(lineLighting)]);
    assert.deepEqual(changed.manifest, original.manifest);
    assert.deepEqual(Object.keys(changed.files), Object.keys(original.files));
    for (const file of Object.keys(original.files)) {
      if (file !== solar) assert.equal(changed.files[file], original.files[file], file);
    }
    assert.doesNotMatch(original.files[solar], /fn parentERPDirectionalTrace\(/);
    assert.match(changed.files[solar], /fn parentERPDirectionalTrace\(/);
  }
});

test('disabled preserves prior source; wet, cloudy and non-world use cannot lose features', () => {
  for (const extra of [{}, { primaryWater: true }, { cloudTransport: true },
    { globalRelief: false, worldGeometry: false, reliefDirectionalBounds: false }]) {
    const params = { ...base, ...extra };
    assert.deepEqual(build(params), build({ ...params, solarParentDirectionalBounds: false }));
    if (Object.keys(extra).length) assert.throws(() => build({ ...params, solarParentDirectionalBounds: true }),
      /Solar parent bounds require|world relief geometry/);
  }
});

test('ordinary owner snapshots eligibility and forwards only clear-bank capability', () => {
  const pro = read('rhi/webgpu-pro-pipelines.js');
  const start = pro.indexOf('    const { reliefDirectionalBounds =');
  const end = pro.indexOf('    if (typeof proPrimarySkyMiss', start);
  const capture = new Function('options', 'globalRelief', 'worldGeometry', 'primaryWater',
    pro.slice(start, end) + '\nreturn () => solarParentDirectionalBounds;');
  for (const globalRelief of [false, true]) for (const worldGeometry of [false, true]) for (const primaryWater of [false, true]) {
    const options = {}, get = capture(options, globalRelief, worldGeometry, primaryWater);
    const expected = globalRelief && worldGeometry && !primaryWater;
    assert.equal(get(), expected);
    options.solarParentDirectionalBounds = !expected;
    assert.equal(get(), expected);
    assert.equal(capture({ solarParentDirectionalBounds: false }, globalRelief, worldGeometry, primaryWater)(), false);
  }
  for (const value of [null, 0, 1, 'true']) assert.throws(() => capture({ solarParentDirectionalBounds: value }, true, true, false), /Solar parent relief/);
  assert.throws(() => capture({ reliefDirectionalBounds: false, solarParentDirectionalBounds: true }, true, true, false), /Solar parent relief/);
  assert.match(pro, /solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false/);
});

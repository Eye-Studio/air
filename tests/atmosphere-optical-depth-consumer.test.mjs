import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadOpticalDepthTransport as loadRayTransport } from './helpers/optical-depth-transport.mjs';

const shellMarker = '  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);';
const occurrences = (source, text) => source.split(text).length - 1;

async function fixture() {
  const transport = await loadRayTransport('direct');
  const canonical = transport.ray.createRayAtmosphereWGSL();
  const transformed = transport.ray.createAtmosphereOpticalDepthConsumerWGSL(canonical);
  const fn = (source, name) => transport.builder.functionRange(source, name).text;
  return { ...transport, canonical, transformed, fn };
}

test('consumer retains the exact canonical geometry prefix once, before any LUT access', async () => {
  const { canonical, transformed, fn } = await fixture();
  const solar = fn(canonical, 'opticalDepthToSun');
  const prefix = solar.slice(0, solar.indexOf(shellMarker));
  const cached = fn(transformed, 'opticalDepthToSun');
  assert.ok(cached.startsWith(prefix));
  assert.equal(occurrences(transformed, prefix), 1);
  assert.equal(occurrences(transformed, 'gravityBodyOccluded('), 1);
  assert.match(prefix, /pos \+ up \* SURFACE_RAY_BIAS, sunDir/);
  assert.match(prefix, /if \(blocked > 0\.0\) \{\s*return -1\.0;/);
  assert.ok(cached.indexOf('return -1.0;') < cached.indexOf('let model ='));
  assert.ok(cached.indexOf('return -1.0;') < cached.indexOf('textureDimensions('));
  assert.match(cached, /clamp\(dot\(up, sunDir\), -1\.0, 1\.0\)/);
});

test('fallback is the exact canonical integration tail without duplicate geometry occlusion', async () => {
  const { canonical, transformed, fn } = await fixture();
  const solar = fn(canonical, 'opticalDepthToSun');
  const signature = solar.slice(0, solar.indexOf('{') + 1)
    .replace('opticalDepthToSun', 'odLutReferenceDepth');
  const reference = fn(transformed, 'odLutReferenceDepth');
  assert.equal(reference, signature + '\n' + solar.slice(solar.indexOf(shellMarker)));
  assert.doesNotMatch(reference, /gravityBodyOccluded|SURFACE_RAY_BIAS|odLutSample|odLutData/);
  assert.equal(occurrences(transformed, shellMarker), 1);
  assert.match(fn(transformed, 'opticalDepthToSun'),
    /return odLutReferenceDepth\(pos, sunDir, atmosphereRadius, scaleHeight\);\s*\}$/);
});

test('all other canonical atmosphere functions and surrounding source remain byte-identical', async () => {
  const { canonical, transformed, fn } = await fixture();
  const names = [...canonical.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);
  assert.ok(names.length >= 5);
  for (const name of names.filter(name => name !== 'opticalDepthToSun')) {
    assert.equal(fn(transformed, name), fn(canonical, name), name);
  }
  const restored = transformed.replace(fn(transformed, 'opticalDepthToSun'),
    fn(canonical, 'opticalDepthToSun'));
  assert.ok(restored.endsWith(canonical));
});

test('consumer rejects noncanonical input rather than transforming a lookalike', async () => {
  const { ray, canonical } = await fixture();
  for (const source of [undefined, null, 42, '', canonical + '\n', canonical.replace('4.0', '8.0')]) {
    assert.throws(() => ray.createAtmosphereOpticalDepthConsumerWGSL(source),
      /Canonical atmosphere source required/);
  }
});

test('changed canonical density is rejected after passing source identity', async () => {
  const { ray, canonical } = await fixture();
  const original = ray.createRayAtmosphereWGSL;
  const changed = canonical.replace('return exp(-h / scaleHeight);', 'return exp(-2.0 * h / scaleHeight);');
  assert.notEqual(changed, canonical);
  // Simulate a future canonical implementation, not merely an invalid caller string.
  ray.createRayAtmosphereWGSL = () => changed;
  try {
    assert.throws(() => ray.createAtmosphereOpticalDepthConsumerWGSL(changed),
      /Optical depth LUT density policy changed/);
  } finally {
    ray.createRayAtmosphereWGSL = original;
  }
});

test('each changed canonical quadrature policy is rejected independently', async () => {
  const { ray, canonical } = await fixture();
  const original = ray.createRayAtmosphereWGSL;
  for (const [before, after] of [
    ['let stepLen = rayLen / 4.0;', 'let stepLen = rayLen / 8.0;'],
    ['i < 4; i = i + 1', 'i < 8; i = i + 1'],
    ['let fi = (f32(i) + 0.5) / 4.0;', 'let fi = (f32(i) + 0.25) / 4.0;'],
  ]) {
    const changed = canonical.replace(before, after);
    assert.notEqual(changed, canonical, before);
    ray.createRayAtmosphereWGSL = () => changed;
    try {
      assert.throws(() => ray.createAtmosphereOpticalDepthConsumerWGSL(changed),
        /Optical depth LUT quadrature policy changed/, before);
    } finally {
      ray.createRayAtmosphereWGSL = original;
    }
  }
});

test('explicit consumer generation leaves ordinary direct graphs unchanged and LUT-free', async () => {
  const { ray, manifest } = await loadRayTransport('direct');
  const options = [{ maxSpheres: 32 }, {
    maxSpheres: 32, worldGeometry: true, primaryWater: false, cloudTransport: false,
  }];
  const before = options.map(value => manifest.buildRayPassWGSL(ray, 'direct', value));
  const canonical = ray.createRayAtmosphereWGSL();
  ray.createAtmosphereOpticalDepthConsumerWGSL(canonical);
  assert.equal(ray.createRayAtmosphereWGSL(), canonical);
  const original = ray.createAtmosphereOpticalDepthConsumerWGSL;
  ray.createAtmosphereOpticalDepthConsumerWGSL = () => { throw new Error('Unexpected LUT admission'); };
  try {
    for (let i = 0; i < options.length; i++) {
      const source = manifest.buildRayPassWGSL(ray, 'direct', options[i]);
      assert.equal(source, before[i]);
      assert.doesNotMatch(source, /\b(?:OdLutModel|OdLutCertificate|odLutTexture|odLutData|odLutReferenceDepth)\b/);
    }
  } finally {
    ray.createAtmosphereOpticalDepthConsumerWGSL = original;
  }
});

test('Naga validates transformed full direct modules, not only standalone LUT helpers', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, async () => {
  const { ray, manifest, canonical, transformed } = await fixture();
  for (const options of [{ maxSpheres: 32 }, {
    maxSpheres: 32, worldGeometry: true, primaryWater: false, cloudTransport: false,
  }]) {
    const source = manifest.buildRayPassWGSL(ray, 'direct', options);
    assert.equal(occurrences(source, canonical), 1, 'Replace exactly one full atmosphere chunk');
    const candidate = source.replace(canonical, transformed);
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: candidate, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.equal(result.status, 0, String(result.error || result.stderr || result.stdout));
    assert.match(result.stdout, /PASS Naga/);
  }
});

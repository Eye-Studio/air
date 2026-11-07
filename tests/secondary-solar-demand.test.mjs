import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreSecondarySolarHistory } from './helpers/secondary-solar-history.mjs';

const { builder, ray, manifest, window } = await loadRayTransport('glass');
const source = builder.functionRange(ray.createRayShadingWGSL(), 'secondaryBounceRadiance').text;
const body = source.slice(source.indexOf('{') + 1, source.lastIndexOf('}'));

// Execute the actual generated branch body with equal-channel scalar radiance.
// This checks host branch semantics/call demand, not WGSL compilation or GPU cost.
const evaluate = new Function('ro', 'rd', 'h', 'u', 'normalize', 'dot', 'max',
  'vec3f', 'getDiffuseSkyColor', 'indirectSunVisibility', 'sunAtmosphereColor',
  'solarDiffuseRadianceScale', body.replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let'));

function run({ enabled = 1, intensity = 10, cosine = 0.5, visibility = 1,
  atmosphere = 1, hit = { t: 2, emission: 0, normal: 1, color: 0.8 } } = {}) {
  const calls = [];
  const value = evaluate(0, 1, hit,
    { sunDirIntensity: { xyz: 1, w: intensity }, atmosphereParams: { x: enabled, z: atmosphere } },
    x => x, () => cosine, Math.max, x => x,
    () => { calls.push('sky'); return 2; },
    () => { calls.push('visibility'); return visibility; },
    () => { calls.push('extinction'); return 0.7; },
    x => x * 0.06);
  return { value, calls };
}

test('secondary solar demand honors Sun enable, intensity and surface orientation', () => {
  for (const settings of [{ enabled: 0 }, { enabled: 0.5 }, { intensity: 0 },
    { intensity: 0.001 }, { cosine: 0 }, { cosine: -1 }, { cosine: 0.0001 }]) {
    const { value, calls } = run(settings);
    assert.deepEqual(calls, ['sky']);
    assert.equal(value, 0.8 * 2 * 0.030, 'Sky is independent of the direct Sun switch');
  }
});

test('blocked solar rays skip extinction but keep the existing sky term', () => {
  for (const visibility of [0, -0]) {
    const { value, calls } = run({ visibility });
    assert.deepEqual(calls, ['visibility', 'sky']);
    assert.equal(value, 0.8 * 2 * 0.030);
  }
});

test('visible solar rays preserve multiplication order and sample extinction after visibility', () => {
  for (const visibility of [1e-30, 0.2, 1]) {
    const { value, calls } = run({ visibility });
    assert.deepEqual(calls, ['visibility', 'extinction', 'sky']);
    assert.equal(value, 0.8 * 0.7 * 0.5 * visibility * (10 * 0.06) + 0.8 * 2 * 0.030);
  }
  const clear = run({ atmosphere: 0 });
  assert.deepEqual(clear.calls, ['visibility', 'sky']);
  assert.equal(clear.value, 0.8 * 1 * 0.5 * 1 * (10 * 0.06) + 0.8 * 2 * 0.030);
});

test('misses and emissive hits retain their early exit without surface solar queries', () => {
  assert.deepEqual(run({ hit: { t: -1 } }), { value: 2 * 1.15, calls: ['sky'] });
  assert.deepEqual(run({ hit: { t: 1, emission: 3, color: 0.8 } }),
    { value: 0.8 * 3, calls: [] });
});

test('strict zero policy does not silently suppress malformed or nonzero visibility', () => {
  for (const visibility of [-1, -1e-30, Infinity, -Infinity, NaN]) {
    const { calls } = run({ visibility });
    assert.deepEqual(calls, ['visibility', 'extinction', 'sky']);
  }
});

test('change leaves indirect sampling and sky normalization untouched', () => {
  const shade = ray.createRayShadingWGSL();
  assert.match(source, /sunVisible != 0\.0 && u\.atmosphereParams\.z > 0\.5/);
  assert.match(source, /let sky = h\.color \* getDiffuseSkyColor\(normalize\(h\.normal \+ sunDir \* 0\.18\)\) \* 0\.030;/);
  assert.match(shade, /return diffuseSurface \* indirect \* \(0\.25 \* 0\.32\);/);
});

test('historical inverse accepts only the exact reviewed whole function', () => {
  const original = restoreSecondarySolarHistory(source);
  assert.notEqual(original, source.replace(/\s+/g, ''));
  for (const changed of [source.replace('sunVisible != 0.0', 'sunVisible > 0.01'),
    source.replace('0.030', '0.040'), source.replace('sunDiff > 0.0001', 'sunDiff > 0.1')]) {
    assert.notEqual(restoreSecondarySolarHistory(changed), original);
  }
  assert.throws(() => restoreSecondarySolarHistory(source + source), /Duplicate/);
});

test('non-path entrypoint dependency closures retain their exact source', () => {
  const baseline = JSON.parse(readFileSync(new URL('./fixtures/scene-body-query-baseline.json', import.meta.url), 'utf8'));
  const before = builder.functionRange(baseline.shading, 'secondaryBounceRadiance').text;
  const select = window.EngineWgslModuleSelector.selectStageModuleSource;
  for (const [pass, entry] of [['trace', 'traceMain'], ['direct', 'directMain'],
    ['resolve', 'resolveMain'], ['output', 'outputMain'], ['atmosphere', 'atmosphereMain']]) {
    const current = manifest.buildRayPassWGSL(ray, pass, { maxSpheres: 32 });
    const previous = current.replace(source, before);
    assert.equal(select(current, entry), select(previous, entry), pass);
  }
});

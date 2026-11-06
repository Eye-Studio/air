import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSpecularCompactFixture } from '../tools/specular-compact-fixture.mjs';
import { splitSpecularSolarVisibility, splitSpecularSkyStage } from '../tools/candidates/specular-solar-splits.mjs';

const { manifest, ray, builder, result } = await loadRayTransport('specular');
const { builder: selector } = await loadRayTransport('glass');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, lineLighting: false };
const original = (primaryWater, cloudTransport = false) => {
  const graph = manifest.buildSpecularTransportWGSL(ray,
    { ...params, primaryWater, cloudTransport, pruneStageFunctions: false });
  // Closed compiler experiments retain their historical, unfused Solar leaf.
  // Only this leaf is restored; ordinary production always keeps the fusion.
  const historical = builder.functionRange(result.helpersWGSL, 'specularLightLeaf').text
    .replace('fn specularLightLeaf(', 'fn specularSolarLight(')
    .replace('shadeInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows)',
      'shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows, leaf.color)');
  const file = 'specular-solar-lighting.wgsl';
  const current = builder.functionRange(graph.files[file], 'specularSolarLight');
  graph.files[file] = graph.files[file].slice(0, current.start) + historical + graph.files[file].slice(current.end);
  return graph;
};
const transform = graph => splitSpecularSolarVisibility(graph, selector.functionRange);
const splitSky = graph => splitSpecularSkyStage(graph, selector.functionRange);
const prune = graph => Object.fromEntries(Object.entries(graph.files).map(([name, code]) =>
  [name, selector.selectStageModuleSource(code, 'specularMain')]));

for (const primaryWater of [false, true]) test(`candidate preserves Specular record ABI and guards (water=${primaryWater})`, () => {
  const graph = original(primaryWater), before = JSON.stringify(graph), next = transform(graph);
  assert.equal(JSON.stringify(graph), before);
  assert.equal(next.manifest.bytesPerPixel, primaryWater ? 1024 : 384);
  const leaf = next.manifest.layouts.SpecularContinuationLeaf;
  assert.equal(leaf.stride, 176);
  assert.deepEqual(JSON.parse(JSON.stringify(leaf.members.filter(f => f.name !== 'solarVisibility'))),
    JSON.parse(JSON.stringify(graph.manifest.layouts.SpecularContinuationLeaf.members)));
  assert.equal(leaf.members.find(f => f.name === 'solarVisibility').offset, 148);
  assert.equal(next.manifest.dispatchWorkgroupsZ.solarVisibility, primaryWater ? 4 : 1);
  const visibility = prune(next)['specular-solar-visibility.wgsl'];
  const color = prune(next)['specular-solar-lighting.wgsl'];
  assert.match(visibility, /\.solarVisibility = specularSolarVisibilityLight/);
  assert.match(visibility, /directionalShadow\(pos, hit.normal, sunDir, hit.isGravityBody\)/);
  assert.match(visibility, /allowMainShadows > 0.5/);
  assert.doesNotMatch(visibility, /fn shadeSolarInternal\b|fn getSkyColor\b|fn cloudOpticalDepth\b/);
  assert.doesNotMatch(color, /fn directionalShadow\b/);
  assert.match(color, /sunShadow = visibility;/);
  assert.match(color, /leaf.solarVisibility/);
  assert.match(color, /color \*= waterAttenuation\(leaf.waterPath\)/);
  // The candidate does not alter ordinary host stage selection.
  assert.equal(Object.keys(original(primaryWater).files).length, 5);
});

test('candidate rejects repeated splitting and incompatible scratch/layout declarations', () => {
  const graph = original(false);
  assert.throws(() => transform(transform(graph)), /Expected five-stage/);
  for (const mutate of [g => { g.manifest.layouts.SpecularContinuationLeaf.stride = 192; },
    g => { g.manifest.layouts.SpecularContinuationLeaf.members.find(f => f.name === 'color').offset = 148; },
    g => { delete g.manifest.tileABI; },
    g => { g.files['specular-solar-lighting.wgsl'] = g.files['specular-solar-lighting.wgsl'].replaceAll('sunShadow = directionalShadow', 'sunShadow = 0.5 * directionalShadow'); }]) {
    const changed = structuredClone(graph); mutate(changed);
    assert.throws(() => transform(changed));
  }
});

test('numeric candidate fixture retains compact buffers, actual entries and two primary/secondary frames', async () => {
  const fixture = await buildSpecularCompactFixture({ solarVisibility: true });
  assert.deepEqual(fixture.strides, [384, 384]);
  assert.deepEqual(fixture.sequences.map(s => s.length), [5, 6]);
  assert.notDeepEqual(fixture.frames[0], fixture.frames[1]);
  assert.match(fixture.shaders[1][3], /fn shadeSolarVisibility/);
});

test('sky split isolates miss radiance, retains visibility bytes and Beer attenuation ownership', async () => {
  for (const primaryWater of [false, true]) {
    const visibility = transform(original(primaryWater));
    const sky = splitSky(visibility);
    assert.equal(sky.manifest.bytesPerPixel, visibility.manifest.bytesPerPixel);
    assert.equal(sky.files['specular-solar-visibility.wgsl'], visibility.files['specular-solar-visibility.wgsl']);
    const files = prune(sky);
    assert.doesNotMatch(files['specular-solar-lighting.wgsl'], /fn getSkyColor\b/);
    assert.match(files['specular-sky-lighting.wgsl'], /fn getSkyColor\b/);
    const fn = selector.functionRange(files['specular-sky-lighting.wgsl'], 'specularSkyLight').text;
    assert.doesNotMatch(fn, /waterAttenuation/);
    assert.match(fn, /else if \(leaf.hit.t < 0.0\)/);
    assert.throws(() => splitSky(sky));
  }
  const fixture = await buildSpecularCompactFixture({ solarVisibility: true, skySplit: true });
  assert.deepEqual(fixture.sequences.map(s => s.length), [5, 7]);
});

test('actual global-relief production candidate and comparison fixture validate through Naga', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, async () => {
  const inputs = [];
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const graph = original(primaryWater, cloudTransport);
    const visibility = transform(graph);
    inputs.push(...Object.values(prune(visibility)));
    inputs.push(...Object.values(prune(splitSky(visibility))));
  }
  inputs.push(...(await buildSpecularCompactFixture({ solarVisibility: true })).shaders.flat());
  inputs.push(...(await buildSpecularCompactFixture({ solarVisibility: true, skySplit: true })).shaders.flat());
  for (const input of inputs) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [],
      { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

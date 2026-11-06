import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const specular = await loadRayTransport('specular');
const plain = value => JSON.parse(JSON.stringify(value));
const phases = ['prepare', 'expand', 'lighting', 'solarLighting', 'compose'];
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const initializers = '  var mainShadows = 1.0;\n  var reflectionShadows = 1.0;\n';
const wetSky = `    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
`;
const drySky = '    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }\n';
const fused = `  var sky = false;
  if (waterMode) {
    sky = leaf.status == f32(WATER_SEC_SKY);
  } else {
    sky = leaf.hit.t < 0.0;
  }
  if (sky) {
    let skyColor = getSkyColor(leaf.rd);
    if (waterMode) { return skyColor * waterAttenuation(leaf.waterPath); }
    return skyColor;
  }
`;
function once(source, anchor, replacement) {
  assert.equal(source.split(anchor).length, 2, `Unique canonical anchor: ${anchor}`);
  return source.replace(anchor, replacement);
}
function solarFromCanonical(leaf, name, flags) {
  return once(once(leaf, `fn ${name}(`, `fn ${name.replace('LightLeaf', 'SolarLight')}(`),
    `shadeInternal(leaf.ro, leaf.rd, leaf.hit, ${flags})`,
    `shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, ${flags}, leaf.color)`);
}
function localFromCanonical(leaf, flags) {
  return once(once(once(once(leaf,
    '  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }\n', ''),
  'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);', 'return vec3f(0.0);'),
  'return getSkyColor(leaf.rd);', 'return vec3f(0.0);'),
  `shadeInternal(leaf.ro, leaf.rd, leaf.hit, ${flags})`,
  `shadeLocalInternal(leaf.ro, leaf.rd, leaf.hit, ${flags})`);
}

test('production Specular has exactly the canonical fused Solar body for every water/cloud variant', () => {
  const { builder, result, manifest, ray } = specular;
  const canonical = builder.functionRange(result.helpersWGSL, 'specularLightLeaf').text;
  assert.equal((canonical.match(/getSkyColor\(/g) || []).length, 2);
  const flags = 'mainShadows, reflectionShadows';
  const oldSolar = solarFromCanonical(canonical, 'specularLightLeaf', flags);
  const expected = once(once(once(oldSolar, initializers, initializers + fused), wetSky, ''), drySky, '');
  const expectedLocal = localFromCanonical(canonical, flags);
  for (const water of [{}, { primaryWater: true }, { primaryWater: false }]) {
    for (const cloudTransport of [false, true]) {
      const options = { maxSpheres: 32, ...water, cloudTransport };
      const graph = manifest.buildSpecularTransportWGSL(ray, options);
      const solar = builder.functionRange(graph.files[files[3]], 'specularSolarLight').text;
      assert.equal(solar, expected, JSON.stringify(options));
      assert.equal((solar.match(/getSkyColor\(/g) || []).length, 1);
      assert.equal(builder.functionRange(graph.files[files[2]], 'specularLightLeaf').text, expectedLocal);
      assert.ok(solar.startsWith(oldSolar.slice(0, oldSolar.indexOf(initializers)) + initializers));
      const tail = '  var color = shadeSolarInternal(';
      assert.equal(solar.slice(solar.indexOf(tail)), oldSolar.slice(oldSolar.indexOf(tail)));
      assert.deepEqual(Object.keys(graph.files), files);
      assert.deepEqual(Array.from(graph.manifest.stageOrder), phases);
      assert.deepEqual(Array.from(graph.manifest.stages), files);
      assert.equal(graph.manifest.bytesPerPixel, water.primaryWater === false ? 384 : 1024);
      for (const layout of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf']) {
        assert.deepEqual(plain(graph.manifest.layouts[layout]), plain(result.manifest.layouts[layout]));
      }
      assert.equal(graph.manifest.binding.group, 2);
      assert.equal(graph.manifest.binding.binding, 0);
      assert.equal(graph.manifest.binding.solarLighting, 'read_write');
      assert.deepEqual(Array.from(graph.manifest.workgroupSize), [8, 8, 1]);
      const stages = manifest.getSpecularTransportStages(options);
      assert.deepEqual(Array.from(stages, s => s.file), files);
      assert.deepEqual(Array.from(stages, s => s.readonly), [false, false, false, false, true]);
      assert.equal(stages[2].workgroupsZ, water.primaryWater === false ? 1 : 4);
      assert.equal(stages[3].workgroupsZ, water.primaryWater === false ? 1 : 4);
    }
  }
  assert.equal(builder.functionRange(result.helpersWGSL, 'specularLightLeaf').text, canonical);
});

test('specular split changes neither input graph nor non-lighting files or storage ABI', () => {
  const { builder, result, lightingBuilder } = specular;
  const graph = builder.createTiledSpecularTransport(result);
  const before = plain(graph);
  const split = lightingBuilder.splitLightingStage(graph, 'specular');
  assert.deepEqual(plain(graph), before);
  for (const file of [files[0], files[1], files[4]]) assert.equal(split.files[file], graph.files[file]);
  for (const key of ['layouts', 'bytesPerPixel', 'tileABI', 'workgroupSize', 'entryPoint', 'retainedResourceGroups']) {
    assert.deepEqual(plain(split.manifest[key]), plain(graph.manifest[key]), key);
  }
});

test('Direct and Glass retain their exact unfused canonical local/Solar leaf policies', async () => {
  for (const kind of ['direct', 'glass']) {
    const { builder, result, lightingBuilder } = await loadRayTransport(kind);
    const split = lightingBuilder.splitLightingStage(result, kind);
    const leafName = kind === 'glass' ? 'continuationLight' : 'directLightLeaf';
    const solarName = kind === 'glass' ? 'continuationSolarLight' : 'directSolarLight';
    const canonical = builder.functionRange(result.files[`${kind}-lighting.wgsl`], leafName).text;
    let expectedSolar, expectedLocal;
    if (kind === 'direct') {
      expectedSolar = solarFromCanonical(canonical, leafName, '1.0, 1.0');
      expectedLocal = localFromCanonical(canonical, '1.0, 1.0');
    } else {
      expectedSolar = once(once(canonical, `fn ${leafName}(`, `fn ${solarName}(`),
        'glassOpaqueShade(leaf.ro, leaf.rd, leaf.hit, leaf.fullShade, leaf.useShaded)',
        'glassSolarShade(leaf.ro, leaf.rd, leaf.hit, leaf.fullShade, leaf.useShaded, leaf.color)');
      expectedLocal = once(once(canonical,
        '  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }\n', ''),
      'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);', 'return vec3f(0.0);');
    }
    assert.equal(builder.functionRange(split.files[`${kind}-solar-lighting.wgsl`], solarName).text, expectedSolar);
    assert.equal(builder.functionRange(split.files[`${kind}-lighting.wgsl`], leafName).text, expectedLocal);
    assert.doesNotMatch(expectedSolar, /var sky = false|let skyColor/);
    assert.deepEqual(plain(split.manifest.layouts), plain(result.manifest.layouts));
    assert.equal(split.manifest.bytesPerPixel, result.manifest.bytesPerPixel);
  }
});

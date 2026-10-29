import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const t = await loadRayTransport('glass');
const { builder, ray, manifest, lightingBuilder: lighting } = t;
const clone = value => JSON.parse(JSON.stringify(value));
const fn = (source, name) => builder.functionRange(source, name).text;
const prune = source => t.window.EngineWgslModuleSelector.selectStageModuleSource(source, 'glassMain');
const solarFile = 'glass-solar-lighting.wgsl';
const visibilityFile = 'glass-solar-visibility.wgsl';
const sun = '  let sunDir = normalize(u.sunDirIntensity.xyz);';
const cloud = '      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {';
const shadow = 'sunShadow = directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody);';

function canonical(primaryWater, sky = false, options = {}) {
  const source = manifest.buildRayPassWGSL(ray, 'glass', { maxSpheres: 32, ...options });
  let graph = lighting.splitLightingStage(ray.createTiledGlassTransport(
    builder.generateGlassContinuations(source, { primaryWater })), 'glass');
  if (!primaryWater) graph = builder.compactOpaqueGlassTransport(graph);
  return sky ? lighting.splitGlassSkyStage(graph) : graph;
}

for (const primaryWater of [true, false]) {
  test(`${primaryWater ? 'full' : 'dry'} baseline uses initialized padding without moving ABI or enabling a stage`, () => {
    const graph = canonical(primaryWater);
    const leaf = graph.manifest.layouts.GlassContinuationLeaf;
    assert.equal(leaf.stride, 176);
    assert.equal(graph.manifest.bytesPerPixel, primaryWater ? 3024 : 1104);
    assert.deepEqual(Object.fromEntries(leaf.members.map(m => [m.name, m.offset])), {
      ro: 0, rd: 16, hit: 32, fullShade: 128, useShaded: 132, inWater: 136,
      waterPath: 140, status: 144, solarVisibility: 148, color: 160, weight: 172,
    });
    assert.equal(leaf.members.find(m => m.name === 'solarVisibility').type, 'f32');
    const expand = graph.files['glass-expand.wgsl'];
    assert.match(fn(expand, 'continuationPackWaterLeaf'),
      /leaf\.status = f32\(geo\.status\);\n  leaf\.solarVisibility = 1\.0;/);
    assert.match(fn(expand, primaryWater ? 'continuationExpand' : 'glassMain'),
      /leaf\.status = f32\(WATER_SEC_OPAQUE\);\n\s+leaf\.solarVisibility = 1\.0;/);
    assert.equal(Object.keys(graph.files).length, 5);
    assert.ok(!Object.hasOwn(graph.files, visibilityFile));
    assert.match(prune(graph.files[solarFile]), /fn directionalShadow\(/);
  });

  for (const sky of [false, true]) {
    test(`${primaryWater ? 'full' : 'dry'} sky=${sky}: scalar-only entry and exact canonical guards/tail`, () => {
      const input = canonical(primaryWater, sky), before = JSON.stringify(input);
      const output = lighting.splitGlassSolarVisibility(input);
      assert.equal(JSON.stringify(input), before);
      for (const key of ['layouts', 'bytesPerPixel', 'tileABI', 'sourceABI', 'workgroupSize', 'entryPoint']) {
        assert.deepEqual(output.manifest[key], input.manifest[key], key);
      }
      const phases = ['prepare', 'expand', 'lighting', ...(sky ? ['skyLighting'] : []),
        'solarVisibility', 'solarLighting', 'compose'];
      assert.deepEqual(Array.from(output.manifest.stageOrder), phases);
      assert.deepEqual(Object.keys(output.files), phases.map(phase =>
        `glass-${phase.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}.wgsl`));
      assert.deepEqual(Array.from(output.manifest.stages), Object.keys(output.files));
      assert.equal(output.manifest.binding.solarVisibility, 'read_write');
      for (const [name, source] of Object.entries(input.files)) {
        if (name !== solarFile) assert.equal(output.files[name], source, name);
      }
      const producer = output.files[visibilityFile], consumer = output.files[solarFile];
      const oldMain = fn(input.files[solarFile], 'glassMain');
      assert.equal(fn(producer, 'glassMain'), oldMain.replace(
        '.color = continuationSolarLight(', '.solarVisibility = continuationSolarVisibilityLight('));
      const main = fn(producer, 'glassMain');
      assert.match(main, /recordIndex >= arrayLength\(&glassStageRecords\)/);
      assert.match(main, /base\.isGlass < 0\.5/);
      assert.match(main, primaryWater ? /gid\.z >= 12u/ : /gid\.z >= 3u/);
      assert.match(main, primaryWater ? /legIndex >= u32\(base\.legCount\)/
        : /legIndex >= u32\(glassStageRecords\[recordIndex\]\.base\.legCount\)/);
      if (primaryWater) {
        assert.match(main, /leafIndex >= count/);
        assert.match(main, /rayCount\) \* 2u, waterMode/);
      }
      assert.deepEqual([...main.matchAll(/glassStageRecords\[[^;\n]+?\.([A-Za-z]+)\s*=/g)]
        .map(m => m[1]), ['solarVisibility']);
      const oldSolar = fn(input.files[solarFile], 'shadeSolarInternal');
      assert.equal(fn(consumer, 'shadeSolarInternal'), oldSolar
        .replace('prior: vec3f) -> vec3f', 'prior: vec3f, visibility: f32) -> vec3f')
        .replace(shadow, 'sunShadow = visibility;'));
      const visibility = fn(producer, 'shadeGlassSolarVisibility');
      assert.ok(visibility.includes(oldSolar.slice(oldSolar.indexOf(sun), oldSolar.indexOf(cloud))));
      assert.match(visibility, /hit\.emission > 0\.001\) \{ return 1\.0; \}/);
      assert.match(visibility, /return sunShadow;[\s\S]*return 1\.0;/);
      const opaque = fn(producer, 'glassSolarVisibilityShade');
      assert.match(opaque, /hit\.t < 0\.0\) \{\n    return 1\.0;/);
      assert.match(opaque, /!\(fullShade > 0\.5\) && !\(useShaded > 0\.5\)/);
      assert.match(opaque, /mainShadows = select\(u\.flags1\.z, 1\.0, fullShade > 0\.5\)/);
      assert.match(opaque, /shadeGlassSolarVisibility\(ro, rd, hit, mainShadows\)/);
      assert.match(fn(producer, 'continuationSolarVisibilityLight'),
        /WATER_SEC_SKY[\s\S]*return 1\.0;[\s\S]*WATER_SEC_OPAQUE[\s\S]*return 1\.0;/);
      assert.equal(fn(consumer, 'continuationSolarLight'), fn(input.files[solarFile], 'continuationSolarLight')
        .replace('leaf.useShaded, leaf.color)', 'leaf.useShaded, leaf.color, leaf.solarVisibility)'));
      assert.match(fn(consumer, 'continuationSolarLight'), /if \(waterMode\) \{ color \*= waterAttenuation\(leaf\.waterPath\); \}/);
      const prunedProducer = prune(producer), prunedConsumer = prune(consumer);
      assert.match(prunedProducer, /fn directionalShadow\(/);
      assert.doesNotMatch(prunedProducer, /\b(?:sunAtmosphereColor|opticalDepthToSun|integrateAtmosphereSegment|getSkyColor|cloudOpticalDepth|waterAttenuation|sampleNightTexture)\b/);
      assert.doesNotMatch(prunedConsumer, /\bdirectionalShadow\b/);
      assert.match(prunedConsumer, /sunShadow != 0\.0/);
      assert.match(prunedConsumer, /sampleNightTexture/);
    });
  }

  test(`${primaryWater ? 'full' : 'dry'} sky and visibility transforms compose in either order`, () => {
    const graph = canonical(primaryWater);
    const skyFirst = lighting.splitGlassSolarVisibility(lighting.splitGlassSkyStage(graph));
    const visibilityFirst = lighting.splitGlassSkyStage(lighting.splitGlassSolarVisibility(graph));
    assert.deepEqual(Object.keys(skyFirst.files), Object.keys(visibilityFirst.files));
    assert.deepEqual(Array.from(skyFirst.manifest.stageOrder), Array.from(visibilityFirst.manifest.stageOrder));
    for (const name of Object.keys(skyFirst.files)) {
      assert.equal(prune(skyFirst.files[name]), prune(visibilityFirst.files[name]), name);
    }
  });
}

test('split fails closed on ABI, graph, collision and canonical guard drift', () => {
  const graph = canonical(true);
  for (const bad of [undefined, null, {}, t.result, canonical(false).files]) {
    assert.throws(() => lighting.splitGlassSolarVisibility(bad));
  }
  assert.throws(() => lighting.splitGlassSolarVisibility(lighting.splitGlassSolarVisibility(graph)));
  for (const mutate of [
    g => { g.manifest.layouts.GlassContinuationLeaf.members.find(m => m.name === 'solarVisibility').offset = 152; },
    g => { g.manifest.layouts.GlassContinuationLeaf.members.find(m => m.name === 'solarVisibility').type = 'u32'; },
    g => { g.manifest.layouts.GlassContinuationLeaf.stride = 192; },
    g => { g.manifest.layouts.GlassContinuationPixel.stride += 16; },
    g => { g.manifest.stageOrder.reverse(); },
    g => { g.files[solarFile] += '\nfn continuationSolarVisibilityLight() {}'; },
    ...[sun, cloud, shadow, 'return hit.color;', 'prior: vec3f) -> vec3f'].map(token => g => {
      assert.ok(g.files[solarFile].includes(token));
      // Target the live solar helper/wrapper, not its retained reference body.
      const name = token === 'return hit.color;' ? 'glassSolarShade' : 'shadeSolarInternal';
      const old = fn(g.files[solarFile], name);
      g.files[solarFile] = g.files[solarFile].replace(old, old.replace(token, ''));
    }),
  ]) {
    const bad = clone(graph);
    mutate(bad);
    assert.throws(() => lighting.splitGlassSolarVisibility(bad));
  }
});

test('Direct generated full and dry split sources remain byte-identical', async () => {
  const direct = await loadRayTransport('direct');
  const expected = ['dc3f78bed8fadd7a496a30c5e5bd7c1a5a978d533facf5ec98cdf9689cab49a0',
    '727892ae8bb15894ce33eb335f666678bfd1ecefecb69618b1e3f06515c07699'];
  for (const [index, primaryWater] of [true, false].entries()) {
    const graph = direct.manifest.buildDirectTransportWGSL(direct.ray, { maxSpheres: 32, primaryWater });
    assert.equal(createHash('sha256').update(JSON.stringify(graph.files)).digest('hex'), expected[index]);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('actual pruned visibility and color modules validate through optional Naga, not GPU acceptance', {
  skip: !validator || !existsSync(validator),
}, () => {
  for (const primaryWater of [true, false]) for (const sky of [false, true]) {
    for (const cloudTransport of [true, false]) {
      const graph = lighting.splitGlassSolarVisibility(canonical(primaryWater, sky,
        { worldGeometry: true, globalRelief: true, cloudTransport }));
      for (const file of [visibilityFile, solarFile]) {
        const r = spawnSync(validator, [], { input: prune(graph.files[file]), encoding: 'utf8',
          windowsHide: true, timeout: 30000 });
        assert.ifError(r.error);
        assert.equal(r.status, 0, `${primaryWater}/${sky}/${cloudTransport}/${file}: ${r.stdout}${r.stderr}`);
      }
    }
  }
});

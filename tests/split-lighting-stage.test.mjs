import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildSplitLightingFixture } from '../tools/split-lighting-fixture.mjs';

const glass = await loadRayTransport('glass');
const specular = await loadRayTransport('specular');
const { lightingBuilder } = glass;
const sunMarker = '  let sunDir = normalize(u.sunDirIntensity.xyz);';
const four = kind => [`${kind}-prepare.wgsl`, `${kind}-expand.wgsl`, `${kind}-lighting.wgsl`, `${kind}-compose.wgsl`];
const five = kind => [
  `${kind}-prepare.wgsl`, `${kind}-expand.wgsl`, `${kind}-lighting.wgsl`,
  `${kind}-solar-lighting.wgsl`, `${kind}-compose.wgsl`,
];

function cloneGraph(graph) {
  return JSON.parse(JSON.stringify(graph));
}

function openBody(fnText) {
  return fnText.slice(fnText.indexOf('{') + 1, fnText.lastIndexOf('}'));
}

function originalShadeParts(builder, lightingWGSL) {
  const text = builder.functionRange(lightingWGSL, 'shadeInternal').text;
  const at = text.indexOf(sunMarker);
  assert.ok(at > 0, 'shadeInternal sunDir marker');
  assert.equal(text.indexOf(sunMarker, at + 1), -1, 'sunDir marker unique');
  const body = openBody(text);
  const bodyAt = body.indexOf(sunMarker);
  assert.ok(bodyAt > 0);
  return {
    text,
    prefixBody: body.slice(0, bodyAt),
    tailBody: body.slice(bodyAt),
  };
}

function abiCore(manifest) {
  return cloneGraph({
    entryPoint: manifest.entryPoint,
    workgroupSize: manifest.workgroupSize,
    layouts: manifest.layouts,
    bytesPerPixel: manifest.bytesPerPixel,
    bindingGroup: manifest.binding?.group,
    bindingIndex: manifest.binding?.binding,
  });
}

function assertRawFour(kind, transport) {
  assert.deepEqual(Object.keys(transport.files), four(kind));
  assert.deepEqual(Array.from(transport.manifest.stages), four(kind));
}

test('helper exposes lightingBuilder.splitLightingStage', () => {
  assert.equal(typeof lightingBuilder?.splitLightingStage, 'function');
  assert.equal(specular.lightingBuilder.splitLightingStage.toString(), lightingBuilder.splitLightingStage.toString());
});

for (const [kind, transport] of [['glass', glass], ['specular', specular]]) {
  const { builder, result, ray, manifest } = transport;

  test(`${kind} raw generate result stays four stages and keeps shadeInternal`, () => {
    assertRawFour(kind, result);
    const shade = builder.functionRange(result.files[`${kind}-lighting.wgsl`], 'shadeInternal').text;
    assert.match(shade, /fn shadeInternal\(/);
    assert.ok(shade.includes(sunMarker));
  });

  test(`${kind} splitLightingStage does not mutate input and fails closed on invalid kinds`, () => {
    const input = cloneGraph(result);
    const before = JSON.stringify(input);
    const split = lightingBuilder.splitLightingStage(input, kind);
    assert.equal(JSON.stringify(input), before, 'input graph must not mutate');
    assert.deepEqual(Object.keys(result.files), four(kind), 'raw result untouched');
    assert.notEqual(split, input);
    assert.deepEqual(Object.keys(split.files), five(kind));
    assert.deepEqual(Array.from(split.manifest.stages), five(kind));
    assert.deepEqual(abiCore(split.manifest), abiCore(result.manifest));
    for (const bad of [null, undefined, '', 'glossy', 'Glass', 'SPECULAR', 0, {}]) {
      assert.throws(() => lightingBuilder.splitLightingStage(cloneGraph(result), bad));
    }
    for (const bad of [null, undefined, {}, { files: {} }, { files: result.files }, result.files]) {
      assert.throws(() => lightingBuilder.splitLightingStage(bad, kind));
    }
  });

  test(`${kind} production build is five pruned stages with local/solar helper split`, () => {
    const build = manifest[`build${kind[0].toUpperCase()}${kind.slice(1)}TransportWGSL`];
    const production = build(ray, { maxSpheres: 32 });
    assert.deepEqual(Object.keys(production.files), five(kind));
    assert.deepEqual(Array.from(production.manifest.stages), five(kind));
    assert.deepEqual(abiCore(production.manifest), abiCore(result.manifest));
    assertRawFour(kind, result);

    const parts = originalShadeParts(builder, result.files[`${kind}-lighting.wgsl`]);
    const localWGSL = production.files[`${kind}-lighting.wgsl`];
    const solarWGSL = production.files[`${kind}-solar-lighting.wgsl`];
    const localShade = builder.functionRange(localWGSL, 'shadeLocalInternal').text;
    const solarShade = builder.functionRange(solarWGSL, 'shadeSolarInternal').text;
    assert.equal(openBody(localShade).replace(/\r/g, ''),
      `${parts.prefixBody}  return outCol;\n`.replace(/\r/g, ''));
    const solarBody = openBody(solarShade).replace(/\r/g, '');
    assert.match(solarBody, /if \(hit\.emission > 0\.001\) \{ return prior; \}/);
    assert.ok(solarBody.includes(parts.tailBody.replace(/\r/g, '')), 'solar tail exact from original');

    assert.doesNotMatch(localWGSL, /\bsunAtmosphereColor\b|\bcloudOpticalDepth\b/);
    assert.doesNotMatch(solarWGSL, /\bheadlampShadow\b|\bshadeLineLights\b/);
    assert.match(localWGSL, /\bshadeLocalInternal\b/);
    assert.match(solarWGSL, /\bshadeSolarInternal\b/);
  });
}

test('glass solar wrappers preserve sky/pass-through and apply Beer once after opaque solar', () => {
  const production = glass.manifest.buildGlassTransportWGSL(glass.ray, { maxSpheres: 32 });
  const solar = production.files['glass-solar-lighting.wgsl'];
  const local = production.files['glass-lighting.wgsl'];
  const glassSolar = glass.builder.functionRange(solar, 'glassSolarShade').text;
  const solarLight = glass.builder.functionRange(solar, 'continuationSolarLight').text;
  assert.match(glassSolar, /getSkyColor|hit\.color/);
  assert.match(glassSolar, /shadeSolarInternal\(/);
  assert.match(solarLight, /glassSolarShade\(/);
  assert.match(solarLight, /if \(waterMode\) \{ color \*= waterAttenuation\(leaf\.waterPath\); \}/);
  const localLight = glass.builder.functionRange(local, 'continuationLight').text;
  assert.match(localLight, /WATER_SEC_SKY[\s\S]*return vec3f\(0\.0\)/);
  assert.doesNotMatch(localLight, /waterAttenuation|getSkyColor/);
  assert.doesNotMatch(localLight, /shadeLocalInternal[\s\S]*if \(waterMode\) \{ color \*= waterAttenuation/);
  assert.doesNotMatch(localLight,
    /var color =[\s\S]*if \(waterMode\) \{ color \*= waterAttenuation\(leaf\.waterPath\); \}/);
});

test('specular solar light keeps original policy with shadeSolarInternal prior color', () => {
  const production = specular.manifest.buildSpecularTransportWGSL(specular.ray, { maxSpheres: 32 });
  const solar = production.files['specular-solar-lighting.wgsl'];
  const solarLight = specular.builder.functionRange(solar, 'specularSolarLight').text;
  const original = specular.builder.functionRange(
    specular.result.helpersWGSL, 'specularLightLeaf').text;
  assert.match(solarLight, /shadeSolarInternal\([\s\S]*leaf\.color/);
  assert.doesNotMatch(solarLight, /\bshadeInternal\b/);
  for (const token of ['WATER_SEC_SKY', 'getSkyColor', 'waterAttenuation', 'useShaded', 'mainShadows']) {
    assert.match(solarLight, new RegExp(token));
    assert.match(original, new RegExp(token));
  }
});

test('specular fusion rejects missing or duplicated canonical sky anchors and shadow initializers', () => {
  const file = 'specular-lighting.wgsl';
  const leaf = specular.builder.functionRange(specular.result.files[file], 'specularLightLeaf').text;
  const anchors = [
    '  var mainShadows = 1.0;\n  var reflectionShadows = 1.0;\n',
    `    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
`,
    '    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }\n',
  ];
  for (const anchor of anchors) for (const replacement of ['', anchor + anchor]) {
    assert.equal(leaf.split(anchor).length, 2);
    const graph = cloneGraph(specular.result);
    graph.files[file] = graph.files[file].replace(leaf, leaf.replace(anchor, replacement));
    const before = JSON.stringify(graph);
    assert.throws(() => lightingBuilder.splitLightingStage(graph, 'specular'), /Lighting split policy changed/);
    assert.equal(JSON.stringify(graph), before, 'Rejection never mutates caller graph');
  }
});

test('split rejects helper collisions and changed phase boundaries', () => {
  for(const kind of ['glass','specular']) {
    const original=kind==='glass'?glass.result:specular.result;
    const name=`${kind}-lighting.wgsl`;
    const builder=kind==='glass'?glass.builder:specular.builder;
    for(const [target,mutate] of [['shadeInternal',s=>s.replace(sunMarker,'')],
      ['shadeInternal',s=>s.replace(sunMarker,sunMarker+'\n'+sunMarker)],
      ['shadeInternal',s=>s+'\nfn shadeLocalInternal() {}'],
      [kind==='glass'?'continuationLight':'specularLightLeaf',s=>s.replace('  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }','')]]) {
      const graph=cloneGraph(original),before=builder.functionRange(graph.files[name],target).text;
      const after=mutate(before);assert.notEqual(after,before);
      graph.files[name]=graph.files[name].replace(before,after);
      assert.throws(()=>lightingBuilder.splitLightingStage(graph,kind));
    }
  }
});

const validator=process.env.AIR_WGSL_VALIDATOR;
test('split numerical fixtures compile in Naga, not GPU acceptance',{
  skip:!validator||!existsSync(validator),
},async()=>{
  for(const kind of ['direct','glass','specular']) {
    const fixture=await buildSplitLightingFixture(kind);
    assert.equal(fixture.shaders.length,kind==='direct'?4:3);
    assert.ok(fixture.colorWords.length>0);
    for(const input of fixture.shaders) {
      const r=spawnSync(validator,[],{input,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
    }
  }
});

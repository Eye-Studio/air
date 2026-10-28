import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, ray, manifest, lightingBuilder } = await loadRayTransport('glass');
const clone = value => JSON.parse(JSON.stringify(value));
const fn = (source, name) => builder.functionRange(source, name).text;
const localFile = 'glass-lighting.wgsl';
const solarFile = 'glass-solar-lighting.wgsl';
const skyFile = 'glass-sky-lighting.wgsl';
const five = ['glass-prepare.wgsl', 'glass-expand.wgsl', localFile, solarFile, 'glass-compose.wgsl'];
const six = [...five.slice(0, 3), skyFile, ...five.slice(3)];
const order = ['prepare', 'expand', 'lighting', 'skyLighting', 'solarLighting', 'compose'];
const build = primaryWater => manifest.buildGlassTransportWGSL(ray, {
  primaryWater, pruneStageFunctions: false, maxSpheres: 32,
});
const split = graph => {
  assert.equal(typeof lightingBuilder.splitGlassSkyStage, 'function', 'experimental API required');
  return lightingBuilder.splitGlassSkyStage(graph);
};
const graphs = [true, false].map(primaryWater => [primaryWater, build(primaryWater)]);

function replaceFunction(graph, file, name, change) {
  const before = fn(graph.files[file], name);
  const after = change(before);
  assert.notEqual(after, before, `negative control must change ${name}`);
  graph.files[file] = graph.files[file].replace(before, after);
}

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

// A scalar sentinel checks only branch ownership in this simple WGSL helper.
// This is deliberately not a WGSL compiler, vector arithmetic or GPU oracle.
function skyBranchOracle(source) {
  const text = fn(source, 'continuationSkyLight');
  const body = text.slice(text.indexOf('{') + 1, -1);
  assert.doesNotMatch(body, /waterAttenuation|shadeSolarInternal|glassSolarShade/);
  return new Function('leaf', 'waterMode', 'getSkyColor', 'f32',
    'WATER_SEC_SKY', 'WATER_SEC_OPAQUE', body);
}

test('experimental API is available without wiring the public Glass graph', () => {
  assert.equal(typeof lightingBuilder.splitGlassSkyStage, 'function');
  for (const [primaryWater, graph] of graphs) {
    assert.deepEqual(Object.keys(graph.files), five);
    assert.deepEqual(clone(graph.manifest.stages), five);
    assert.deepEqual(clone(graph.manifest.stageOrder), order.filter(s => s !== 'skyLighting'));
    const publicGraph = manifest.buildGlassTransportWGSL(ray, { primaryWater, maxSpheres: 32 });
    assert.deepEqual(Object.keys(publicGraph.files), five);
    assert.doesNotMatch(Object.values(publicGraph.files).join('\n'), /\bcontinuationSkyLight\b/);
  }
});

for (const [primaryWater, original] of graphs) {
  const mode = primaryWater ? 'full' : 'compact';

  test(`${mode}: six ordered stages preserve input, scratch ABI and all unrelated sources`, () => {
    const input = freeze(clone(original));
    const before = JSON.stringify(input);
    const result = split(input);
    assert.equal(JSON.stringify(input), before);
    assert.notEqual(result, input);
    assert.notEqual(result.files, input.files);
    assert.notEqual(result.manifest, input.manifest);
    assert.deepEqual(Object.keys(result.files), six);
    assert.deepEqual(clone(result.manifest.stages), six);
    assert.deepEqual(clone(result.manifest.stageOrder), order);
    assert.equal(result.manifest.bytesPerPixel, primaryWater ? 3024 : 1104);
    for (const key of ['entryPoint', 'workgroupSize', 'layouts', 'bytesPerPixel',
      'recordType', 'primaryWater', 'tileABI', 'retainedResourceGroups', 'memoryExamples']) {
      assert.deepEqual(result.manifest[key], input.manifest[key], key);
    }
    assert.deepEqual(clone(result.manifest.binding), { ...clone(input.manifest.binding), skyLighting: 'read_write' });
    for (const file of five.filter(file => file !== solarFile)) {
      assert.equal(result.files[file], input.files[file], `${file} must be byte-identical`);
    }
    const expected = clone(input);
    replaceFunction(expected, solarFile, 'glassSolarShade', source =>
      source.replace('return getSkyColor(rd);', 'return prior;'));
    replaceFunction(expected, solarFile, 'continuationSolarLight', source =>
      source.replace('return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);',
        'return leaf.color * waterAttenuation(leaf.waterPath);'));
    const expectedSolar = expected.files[solarFile];
    assert.notEqual(expectedSolar, input.files[solarFile]);
    assert.ok(result.files[solarFile] === expectedSolar, 'only the two sky ownership sites may change');
  });

  test(`${mode}: sky/solar keep exact tile, capacity and active leg ownership guards`, () => {
    const result = split(original);
    const solarMain = fn(original.files[solarFile], 'glassMain');
    assert.equal(fn(result.files[solarFile], 'glassMain'), solarMain);
    assert.equal(fn(result.files[skyFile], 'glassMain'),
      solarMain.replace('continuationSolarLight(leaf,', 'continuationSkyLight(leaf,'));
    const main = fn(result.files[skyFile], 'glassMain');
    for (const guard of ['if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }',
      'if (recordIndex >= arrayLength(&glassStageRecords)) { return; }',
      `if (gid.z >= ${primaryWater ? 12 : 3}u) { return; }`,
      'if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }',
      primaryWater ? 'let legIndex = gid.z / 4u;' : 'let legIndex = gid.z;',
      primaryWater ? 'if (legIndex >= u32(base.legCount)) { return; }'
        : 'if (legIndex >= u32(glassStageRecords[recordIndex].base.legCount)) { return; }',
      ...(primaryWater ? ['let leafIndex = gid.z % 4u;', 'if (leafIndex >= count) { return; }'] : [])]) {
      assert.ok(main.includes(guard), guard);
    }
    assert.ok(main.includes(`continuationSkyLight(leaf, ${primaryWater ? 'waterMode' : 'false'})`));
    assert.equal((main.match(/\.color\s*=/g) || []).length, 1);
    for (const name of ['glassTilePixel', 'glassTileRecordIndex']) {
      assert.equal(fn(result.files[skyFile], name), fn(original.files[solarFile], name));
    }
    const declarations = source => [...source.matchAll(/struct\s+\w+\s*\{[^}]*\}/g)].map(m => m[0]);
    assert.deepEqual(declarations(result.files[skyFile]), declarations(original.files[solarFile]));
    assert.equal(result.files[skyFile].match(/@group\(2\) @binding\(0\)[^;]+;/)?.[0],
      original.files[solarFile].match(/@group\(2\) @binding\(0\)[^;]+;/)?.[0]);
  });

  test(`${mode}: sky handles water SKY and opaque misses but preserves prior/inactive color`, () => {
    const result = split(original);
    const evaluate = skyBranchOracle(result.files[skyFile]);
    const sky = 71, opaque = 83, inactive = 97;
    for (const waterMode of [false, true]) for (const status of [sky, opaque, inactive]) {
      for (const t of [-1, 0, 2]) for (const prior of [0, 19]) {
        let calls = 0;
        const leaf = { rd: 7, status, hit: { t }, color: prior };
        const value = evaluate(leaf, waterMode, rd => { calls++; assert.equal(rd, 7); return 101; },
          Number, sky, opaque);
        const isSky = waterMode ? status === sky || (status === opaque && t < 0) : t < 0;
        assert.equal(value, isSky ? 101 : prior, JSON.stringify({ waterMode, status, t, prior }));
        assert.equal(calls, Number(isSky));
      }
    }
    const solar = fn(result.files[solarFile], 'continuationSolarLight');
    assert.match(solar, /return leaf\.color \* waterAttenuation\(leaf\.waterPath\);/);
    assert.match(fn(result.files[solarFile], 'glassSolarShade'), /if \(hit\.t < 0\.0\)\s*\{\s*return prior;/);
    assert.doesNotMatch(solar, /getSkyColor/);
    assert.match(fn(original.files[localFile], 'continuationLight'),
      /if \(!\(leaf\.status == f32\(WATER_SEC_OPAQUE\)\)\) \{ return vec3f\(0\.0\); \}/);
  });

  test(`${mode}: independent pruning closes sky/solar dependencies and retains other bodies exactly`, () => {
    const result = split(original);
    for (const file of six) {
      const selected = builder.selectStageModuleSource(result.files[file], 'glassMain');
      const names = [...selected.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
      assert.equal(names.length, new Set(names).size, `${file}: no duplicate functions`);
      for (const name of names) assert.equal(fn(selected, name), fn(result.files[file], name), `${file}:${name}`);
      if (file === skyFile) {
        assert.match(selected, /\bfn getSkyColor\(/);
        assert.doesNotMatch(selected, /\b(?:shadeSolarInternal|glassSolarShade|continuationSolarLight)\s*\(/);
      } else if (file === solarFile) {
        assert.match(selected, /\bfn shadeSolarInternal\(/);
        assert.doesNotMatch(selected, /\bgetSkyColor\s*\(/);
      } else {
        assert.equal(selected, builder.selectStageModuleSource(original.files[file], 'glassMain'), file);
      }
    }
  });

  test(`${mode}: malformed graphs and duplicate sky ownership fail without mutating inputs`, () => {
    const mutations = [
      ['missing solar source', graph => { delete graph.files[solarFile]; }],
      ['non-string solar source', graph => { graph.files[solarFile] = null; }],
      ['wrong entry point', graph => { graph.manifest.entryPoint = 'specularMain'; }],
      ['missing layouts', graph => { delete graph.manifest.layouts; }],
      ['wrong scratch bytes', graph => { graph.manifest.bytesPerPixel++; }],
      ['sky file collision', graph => { graph.files[skyFile] = graph.files[solarFile]; }],
      ['sky helper collision', graph => { graph.files[solarFile] += '\nfn continuationSkyLight() {}\n'; }],
      ['already split order', graph => { graph.manifest.stageOrder = [...order]; }],
    ];
    const accepted = [];
    for (const [label, mutate] of mutations) {
      const input = clone(original);
      mutate(input);
      const before = JSON.stringify(input);
      let rejected = false;
      try { split(input); } catch { rejected = true; }
      if (!rejected) accepted.push(label);
      assert.equal(JSON.stringify(input), before);
    }
    assert.throws(() => split(split(original)), 'already split graph rejected');
    for (const input of [undefined, null, {}, { files: {} }, { manifest: original.manifest }]) {
      assert.throws(() => split(input));
    }
    assert.deepEqual(accepted, [], 'malformed inputs must all be rejected');
  });

  test(`${mode}: removed, duplicated and changed sky split markers fail closed`, () => {
    const markers = [
      ['glassSolarShade', 'return getSkyColor(rd);', 'return getSkyColor(-rd);'],
      ['continuationSolarLight', 'return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);',
        'return getSkyColor(leaf.rd);'],
    ];
    for (const [name, marker, changed] of markers) for (const replacement of ['', `${marker}\n${marker}`, changed]) {
      const input = clone(original);
      replaceFunction(input, solarFile, name, source => source.replace(marker, replacement));
      const before = JSON.stringify(input);
      assert.throws(() => split(input), `${name}: ${replacement}`);
      assert.equal(JSON.stringify(input), before);
    }
  });
}

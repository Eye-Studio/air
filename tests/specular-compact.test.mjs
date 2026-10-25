import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildSpecularCompactFixture } from '../tools/specular-compact-fixture.mjs';

const { builder, ray, manifest, lightingBuilder, source } = await loadRayTransport('specular');
const stages = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const fn = (code, name) => builder.functionRange(code, name).text;
const plain = value => JSON.parse(JSON.stringify(value));
const graph = primaryWater => lightingBuilder.splitLightingStage(builder.createTiledSpecularTransport(
  builder.generateSpecularContinuations(source, { primaryWater })), 'specular');
const build = options => manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, ...options });
const compact = build({ primaryWater: false });

test('default and explicit water retain exactly the canonical five-stage sources and 1024-byte ABI', () => {
  const canonical = graph(true);
  const defaultRaw = builder.generateSpecularContinuations(source);
  assert.deepEqual(plain(defaultRaw), plain(builder.generateSpecularContinuations(source, { primaryWater: true })));
  assert.deepEqual(plain(builder.generateSpecularContinuations(source, { primaryWater: undefined })), plain(defaultRaw));
  for (const options of [{}, { primaryWater: undefined }, { primaryWater: true }]) {
    const full = build(options);
    assert.equal(full.manifest.primaryWater, true);
    assert.equal(full.manifest.bytesPerPixel, 1024);
    assert.deepEqual(Object.keys(full.files), stages);
    assert.deepEqual(plain(full.files), plain(build({ primaryWater: true }).files));
    assert.deepEqual(plain(build({ ...options, pruneStageFunctions: false }).files), plain(canonical.files));
    for (const code of Object.values(full.files)) assert.doesNotMatch(code, /SpecularCompactPixel/);
  }
});

test('only explicit false selects the 384-byte meta/base/single-leaf storage ABI', () => {
  const abi = compact.manifest;
  assert.equal(abi.primaryWater, false);
  assert.equal(abi.recordType, 'SpecularCompactPixel');
  assert.equal(abi.bytesPerPixel, 384);
  const layout = abi.layouts.SpecularCompactPixel;
  assert.equal(layout.alignment, 16);
  assert.equal(layout.stride, 384);
  assert.deepEqual(plain(layout.members.map(({ name, offset, size }) => ({ name, offset, size }))), [
    { name: 'isSpecular', offset: 0, size: 4 },
    { name: 'usePassThrough', offset: 4, size: 4 },
    { name: 'atmosphereDist', offset: 8, size: 4 },
    { name: 'pad', offset: 12, size: 4 },
    { name: 'base', offset: 16, size: 192 },
    { name: 'leaf', offset: 208, size: 176 },
  ]);
  assert.equal(abi.layouts.SpecularStageBase.stride, 192);
  assert.equal(abi.layouts.SpecularContinuationLeaf.stride, 176);
  for (const { width, height, bytes, MiB } of abi.memoryExamples) {
    assert.equal(bytes, width * height * 384);
    assert.equal(MiB, bytes / 1048576);
  }
  for (const [name, code] of Object.entries(compact.files)) {
    assert.match(code, new RegExp(`@group\\(2\\) @binding\\(0\\) var<storage, ${name === stages[4] ? 'read' : 'read_write'}> specularStageRecords: array<SpecularCompactPixel>;`));
    const record = code.match(/struct SpecularCompactPixel\s*\{([^}]*)\}/);
    assert.ok(record, name);
    assert.match(record[1], /leaf: SpecularContinuationLeaf/);
    assert.doesNotMatch(record[1], /parent|array</);
  }
});

test('compaction does not mutate the input and preserves stage, tile and shared layouts', () => {
  const input = graph(false), before = JSON.stringify(input);
  const result = builder.compactOpaqueSpecularTransport(input);
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(result, input);
  assert.notEqual(result.files, input.files);
  assert.notEqual(result.manifest, input.manifest);
  assert.deepEqual(Object.keys(result.files), stages);
  for (const key of ['stages', 'stageOrder', 'tileABI', 'binding', 'workgroupSize', 'retainedResourceGroups']) {
    assert.deepEqual(plain(result.manifest[key]), plain(input.manifest[key]), key);
  }
  for (const key of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf']) {
    assert.deepEqual(plain(result.manifest.layouts[key]), plain(input.manifest.layouts[key]), key);
  }
});

test('compaction rejects raw, untiled, unsplit, water, malformed and already compact graphs', () => {
  const raw = builder.generateSpecularContinuations(source, { primaryWater: false });
  const noCapability = plain(graph(false));
  delete noCapability.manifest.primaryWater;
  const wrongStride = plain(graph(false));
  wrongStride.manifest.bytesPerPixel = 384;
  for (const bad of [undefined, null, {}, raw, builder.createTiledSpecularTransport(raw),
    lightingBuilder.splitLightingStage(raw, 'specular'), graph(true), graph(undefined),
    noCapability, wrongStride, compact]) {
    assert.throws(() => builder.compactOpaqueSpecularTransport(bad), /Expected tiled five-stage water-free Specular graph/);
  }
});

test('primaryWater options fail closed on non-boolean capability values', () => {
  for (const primaryWater of [null, 0, 1, '', 'false', 'true', [], {}, new Boolean(false)]) {
    for (const call of [() => builder.generateSpecularContinuations(source, { primaryWater }),
      () => build({ primaryWater })]) {
      assert.throws(call, error => error.name === 'TypeError' && /primaryWater must be boolean/.test(error.message));
    }
  }
});

test('every compact stage guards tile, target and capacity before storage or texture work', () => {
  for (const [name, code] of Object.entries(compact.files)) {
    const main = fn(code, 'specularMain');
    const target = 'if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    const capacity = 'if (recordIndex >= arrayLength(&specularStageRecords)) { return; }';
    for (const expression of ['let pixel = glassTilePixel(gid);', target,
      'let recordIndex = glassTileRecordIndex(gid);', capacity]) assert.ok(main.includes(expression), `${name}: ${expression}`);
    assert.ok(main.indexOf(target) < main.indexOf(capacity), name);
    const guarded = main.slice(main.indexOf(capacity) + capacity.length);
    assert.doesNotMatch(main.slice(0, main.indexOf(capacity)), /specularStageRecords\[|textureLoad|loadPrimaryHit/);
    assert.match(guarded, /specularStageRecords\[/);
    assert.doesNotMatch(main, /\.parent\b|\.leaves\b/);
    assert.match(fn(code, 'glassTilePixel'), /gid\.x >= glassTile\.extent\.x \|\| gid\.y >= glassTile\.extent\.y/);
    assert.match(fn(code, 'glassTilePixel'), /return vec2i\(-1, -1\)/);
    assert.match(fn(code, 'glassTilePixel'), /gid\.xy \+ glassTile\.origin/);
    assert.match(fn(code, 'glassTileRecordIndex'), /return gid\.y \* glassTile\.extent\.x \+ gid\.x;/);
  }
});

test('local and solar stages have one gid.z owner and only write its leaf color', () => {
  for (const [name, helper] of [[stages[2], 'specularLightLeaf'], [stages[3], 'specularSolarLight']]) {
    const main = fn(compact.files[name], 'specularMain');
    const owner = 'if (gid.z >= 1u) { return; }';
    const eligible = 'if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
    assert.ok(main.includes(owner));
    assert.ok(main.includes(eligible));
    assert.ok(main.indexOf(owner) < main.indexOf('let leaf ='));
    assert.ok(main.indexOf(eligible) < main.indexOf('let leaf ='));
    assert.equal((main.match(/specularStageRecords\[recordIndex\][^;\n]* = /g) || []).length, 1);
    assert.ok(main.includes(`specularStageRecords[recordIndex].leaf.color = ${helper}(leaf, false);`));
    assert.doesNotMatch(main, /leafIndex|leafCount|for\s*\(/);
  }
});

test('canonical preparation, local and solar shading helpers are byte-identical', () => {
  const canonical = build({ primaryWater: true });
  for (const [stage, helpers] of [[stages[0], ['specularStagePrepare']],
    [stages[2], ['specularLightLeaf', 'shadeLocalInternal']],
    [stages[3], ['specularSolarLight', 'shadeSolarInternal']]]) {
    for (const helper of helpers) assert.equal(fn(compact.files[stage], helper), fn(canonical.files[stage], helper), helper);
  }
  const expand = fn(compact.files[stages[1]], 'specularMain');
  assert.match(expand, /let h2 = traceScene\(base\.reflOrigin, base\.reflDir\);/);
  assert.match(expand, /leaf\.hit = h2;/);
  assert.match(expand, /leaf\.useShaded = base\.useShaded;/);
  assert.doesNotMatch(expand, /traceWaterSecondaryGeometry|waterMode|rayCount|fresnel/);
});

test('compose preserves both ordered attenuation sites, exact mix and inactive pass-through', () => {
  const code = compact.files[stages[4]];
  const reflection = fn(code, 'specularCompactReflectionColor');
  assert.equal((reflection.match(/attenuatePrimaryWater\(/g) || []).length, 2);
  assert.match(reflection, /var color = pixel\.leaf\.color;\s+color = attenuatePrimaryWater\(base\.reflOrigin, pixel\.leaf\.hit, color\);\s+return attenuatePrimaryWater\(base\.camPos, base\.primaryHit, color\);/);
  const canonicalMix = fn(build({ primaryWater: true }).files[stages[4]], 'specularStageMix');
  assert.equal(fn(code, 'specularCompactMix'), canonicalMix
    .replace('specularStageMix(', 'specularCompactMix(')
    .replace('SpecularContinuationPixel', 'SpecularCompactPixel')
    .replace('specularStageReflectionColor(pixel)', 'specularCompactReflectionColor(pixel)'));
  assert.match(fn(code, 'specularCompactMix'), /return mix\(base\.baseColor, reflColor, base\.mixFactor \* 0\.9 \* base\.reflectionFade\);/);
  const canonicalMain = fn(build({ primaryWater: true }).files[stages[4]], 'specularMain');
  assert.equal(fn(code, 'specularMain'), canonicalMain.replace(
    'specularStageMix(specularStageRecords[recordIndex])', 'specularCompactMix(specularStageRecords[recordIndex])'));
});

const validator = process.env.AIR_WGSL_VALIDATOR;

test('opaque trace or composition policy changes cannot silently retain a stale compact implementation', () => {
  const base = graph(false);
  const mutations = [
    ['specular-expand.wgsl', 'let h2 = traceScene(base.reflOrigin, base.reflDir);', 'let h2 = traceScene(base.reflOrigin + vec3f(1.0), base.reflDir);'],
    ['specular-compose.wgsl', 'color = attenuatePrimaryWater(base.reflOrigin, parent.reflected, color);', 'color = attenuatePrimaryWater(base.reflOrigin, parent.reflected, color) * 0.5;'],
  ];
  for (const [file, before, after] of mutations) {
    assert.ok(base.files[file].includes(before));
    const changed = { ...base, files: { ...base.files, [file]: base.files[file].replace(before, after) } };
    assert.throws(() => builder.compactOpaqueSpecularTransport(changed), /policy changed/);
  }
});

test('numeric fixture executes actual five entries over two distinct primary/secondary frames', async () => {
  const fixture = await buildSpecularCompactFixture();
  assert.deepEqual(fixture.strides, [1024, 384]);
  assert.equal(fixture.width, 7);
  assert.equal(fixture.height, 3);
  assert.notDeepEqual(fixture.frames[0], fixture.frames[1]);
  for (const variant of fixture.shaders) {
    assert.equal(variant.length, 5);
    for (const source of variant) assert.match(source, /fn specularMain\(/);
  }
});

test('numeric comparison modules validate through Naga before GPU execution', {
  skip: !validator || !existsSync(validator),
}, async () => {
  for (const stages of (await buildSpecularCompactFixture()).shaders) for (const input of stages) {
    const checked = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  }
});
test('actual five compact production modules validate through Naga, not GPU execution', {
  skip: !validator || !existsSync(validator),
}, () => {
  assert.equal(Object.keys(compact.files).length, 5);
  for (const [name, input] of Object.entries(compact.files)) {
    const checked = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, `${name}: ${checked.stdout}${checked.stderr}`);
  }
});

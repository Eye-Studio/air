import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildGlassCompactFixture } from '../tools/glass-compact-fixture.mjs';

const { builder, ray, manifest, lightingBuilder, source } = await loadRayTransport('glass');
const stages = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
  'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
const fn = (code, name) => builder.functionRange(code, name).text;
const plain = value => JSON.parse(JSON.stringify(value));
const tiled = primaryWater => lightingBuilder.splitLightingStage(
  ray.createTiledGlassTransport(builder.generateGlassContinuations(source, { primaryWater })), 'glass');
const build = options => manifest.buildGlassTransportWGSL(ray, { maxSpheres: 32, ...options });
const compact = build({ primaryWater: false });

test('QA dry leaf reconstruction reduces stride without changing default storage', () => {
  const candidate = builder.compactOpaqueGlassTransport(tiled(false), { reconstructLeaf: true });
  assert.equal(candidate.manifest.bytesPerPixel, 912);
  assert.equal(compact.manifest.bytesPerPixel, 1104);
  for (const stage of stages) assert.doesNotMatch(candidate.files[stage], /parents\[legIndex\]\.leaf/);
  assert.match(candidate.files['glass-expand.wgsl'], /parents\[legIndex\]\.hit = resolved;/);
  assert.match(candidate.files['glass-solar-lighting.wgsl'], /leaf\.color = glassStageRecords\[recordIndex\]\.parents\[legIndex\]\.color;/);
  assert.throws(() => builder.compactOpaqueGlassTransport(tiled(true), { reconstructLeaf: true }), /water-free/);
});

test('compact resolve setup is derived from the canonical expansion, not copied policy', () => {
  const input = tiled(false);
  input.files['glass-expand.wgsl'] = input.files['glass-expand.wgsl']
    .replace('  var resolved = leg.hit;', '  var resolved = leg.hit;\n  resolved.color += vec3f(0.125);');
  const output = builder.compactOpaqueGlassTransport(input);
  assert.match(fn(output.files['glass-expand.wgsl'], 'glassMain'), /resolved\.color \+= vec3f\(0\.125\)/);
  const drift = tiled(false);
  drift.files['glass-expand.wgsl'] = drift.files['glass-expand.wgsl']
    .replace('  parent.pathDist = dist;', '  parent.pathDist = dist + 1.0;');
  assert.throws(() => builder.compactOpaqueGlassTransport(drift), /Continuation policy changed/);
});

test('default and explicit water retain exactly the canonical five-stage sources and 3024-byte ABI', () => {
  const canonical = tiled(true);
  const defaultRaw = builder.generateGlassContinuations(source);
  assert.deepEqual(plain(defaultRaw.files), plain(builder.generateGlassContinuations(source, { primaryWater: true }).files));
  assert.equal(defaultRaw.helpersWGSL, builder.generateGlassContinuations(source, { primaryWater: true }).helpersWGSL);
  assert.deepEqual(plain(builder.generateGlassContinuations(source, { primaryWater: undefined }).files), plain(defaultRaw.files));
  for (const options of [{}, { primaryWater: undefined }, { primaryWater: true }]) {
    const full = build(options);
    assert.equal(full.manifest.primaryWater, true);
    assert.equal(full.manifest.bytesPerPixel, 3024);
    assert.deepEqual(Object.keys(full.files), stages);
    assert.deepEqual(plain(full.files), plain(build({ primaryWater: true }).files));
    assert.deepEqual(plain(build({ ...options, pruneStageFunctions: false }).files), plain(canonical.files));
    for (const code of Object.values(full.files)) assert.doesNotMatch(code, /GlassCompactPixel|GlassCompactParent/);
  }
});

test('only explicit false selects the 1104-byte base/three-parent storage ABI', () => {
  const abi = compact.manifest;
  assert.equal(abi.primaryWater, false);
  assert.equal(abi.recordType, 'GlassCompactPixel');
  assert.equal(abi.bytesPerPixel, 1104);
  const layout = abi.layouts.GlassCompactPixel;
  assert.equal(layout.alignment, 16);
  assert.equal(layout.stride, 1104);
  assert.deepEqual(plain(layout.members.map(({ name, offset, size }) => ({ name, offset, size }))), [
    { name: 'base', offset: 0, size: 528 },
    { name: 'parents', offset: 528, size: 576 },
  ]);
  assert.equal(abi.layouts.GlassCompactParent.alignment, 16);
  assert.equal(abi.layouts.GlassCompactParent.stride, 192);
  assert.deepEqual(plain(abi.layouts.GlassCompactParent.members.map(({ name, offset, size }) => ({ name, offset, size }))), [
    { name: 'pathDist', offset: 0, size: 4 },
    { name: 'skipAtm', offset: 4, size: 4 },
    { name: 'leaf', offset: 16, size: 176 },
  ]);
  assert.equal(abi.layouts.GlassStagePixel.stride, 528);
  assert.equal(abi.layouts.GlassContinuationLeaf.stride, 176);
  for (const { width, height, bytes, MiB } of abi.memoryExamples) {
    assert.equal(bytes, width * height * 1104);
    assert.equal(MiB, bytes / 1048576);
  }
  for (const [name, code] of Object.entries(compact.files)) {
    assert.match(code, new RegExp(`@group\\(2\\) @binding\\(0\\) var<storage, ${name === stages[4] ? 'read' : 'read_write'}> glassStageRecords: array<GlassCompactPixel>;`));
    const record = code.match(/struct GlassCompactPixel\s*\{([^}]*)\}/);
    assert.ok(record, name);
    assert.match(record[1], /parents: array<GlassCompactParent, 3>/);
    assert.doesNotMatch(record[1], /GlassContinuationParent|leaves/);
    const parent = code.match(/struct GlassCompactParent\s*\{([^}]*)\}/);
    assert.ok(parent, name);
    assert.match(parent[1], /leaf: GlassContinuationLeaf/);
    assert.doesNotMatch(parent[1], /resolved|waterMode|exiting|fresnel|rayCount|array</);
  }
});

test('compaction does not mutate the input and preserves stage, tile and shared layouts', () => {
  const input = tiled(false), before = JSON.stringify(input);
  const result = builder.compactOpaqueGlassTransport(input);
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(result, input);
  assert.notEqual(result.files, input.files);
  assert.notEqual(result.manifest, input.manifest);
  assert.deepEqual(Object.keys(result.files), stages);
  for (const key of ['stages', 'stageOrder', 'tileABI', 'binding', 'workgroupSize', 'retainedResourceGroups']) {
    assert.deepEqual(plain(result.manifest[key]), plain(input.manifest[key]), key);
  }
  for (const key of ['Hit', 'GlassStageLeg', 'GlassStagePixel', 'GlassContinuationLeaf']) {
    assert.deepEqual(plain(result.manifest.layouts[key]), plain(input.manifest.layouts[key]), key);
  }
});

test('compaction rejects raw, untiled, unsplit, water, malformed and already compact graphs', () => {
  const raw = builder.generateGlassContinuations(source, { primaryWater: false });
  const noCapability = plain(tiled(false));
  delete noCapability.manifest.primaryWater;
  const wrongStride = plain(tiled(false));
  wrongStride.manifest.bytesPerPixel = 1104;
  for (const bad of [undefined, null, {}, raw, ray.createTiledGlassTransport(raw),
    lightingBuilder.splitLightingStage(raw, 'glass'), tiled(true), tiled(undefined),
    noCapability, wrongStride, compact]) {
    assert.throws(() => builder.compactOpaqueGlassTransport(bad), /Expected tiled five-stage water-free Glass graph/);
  }
});

test('primaryWater options fail closed on non-boolean capability values', () => {
  for (const primaryWater of [null, 0, 1, '', 'false', 'true', [], {}, new Boolean(false)]) {
    for (const call of [() => builder.generateGlassContinuations(source, { primaryWater }),
      () => build({ primaryWater })]) {
      assert.throws(call, error => error.name === 'TypeError' && /primaryWater must be boolean/.test(error.message));
    }
  }
});

test('every compact stage guards tile, target and capacity before storage or texture work', () => {
  for (const [name, code] of Object.entries(compact.files)) {
    const main = fn(code, 'glassMain');
    const target = 'if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    const capacity = 'if (recordIndex >= arrayLength(&glassStageRecords)) { return; }';
    for (const expression of ['let pixel = glassTilePixel(gid);', target,
      'let recordIndex = glassTileRecordIndex(gid);', capacity]) assert.ok(main.includes(expression), `${name}: ${expression}`);
    assert.ok(main.indexOf(target) < main.indexOf(capacity), name);
    assert.doesNotMatch(main.slice(0, main.indexOf(capacity)), /glassStageRecords\[|textureLoad|loadPrimaryHit/);
    assert.match(main.slice(main.indexOf(capacity) + capacity.length), /glassStageRecords\[/);
    assert.doesNotMatch(main, /\.resolved\b|\.leaves\b|waterMode|traceWaterSecondaryGeometry/);
    assert.match(fn(code, 'glassTilePixel'), /gid\.x >= glassTile\.extent\.x \|\| gid\.y >= glassTile\.extent\.y/);
    assert.match(fn(code, 'glassTilePixel'), /return vec2i\(-1, -1\)/);
    assert.match(fn(code, 'glassTileRecordIndex'), /return gid\.y \* glassTile\.extent\.x \+ gid\.x;/);
  }
});

test('local and solar stages use three dense owners and only write one opaque leaf color per leg', () => {
  for (const [name, helper] of [[stages[2], 'continuationLight'], [stages[3], 'continuationSolarLight']]) {
    const main = fn(compact.files[name], 'glassMain');
    const owner = 'if (gid.z >= 3u) { return; }';
    const eligible = 'if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }';
    assert.ok(main.includes(owner));
    assert.ok(main.includes(eligible));
    assert.ok(main.includes('let legIndex = gid.z;'));
    assert.doesNotMatch(main, /leafIndex|gid\.z\s*[/%]/);
    assert.ok(main.indexOf(owner) < main.indexOf('let leaf ='));
    assert.equal((main.match(/glassStageRecords\[recordIndex\][^;\n]* = /g) || []).length, 1);
    assert.ok(main.includes(`glassStageRecords[recordIndex].parents[legIndex].leaf.color = ${helper}(leaf, false);`));
    assert.doesNotMatch(main, /for\s*\(/);
  }
});

test('canonical preparation and local/solar shade helpers are byte-identical', () => {
  const canonical = build({ primaryWater: true });
  for (const [stage, helpers] of [[stages[0], ['glassStagePrepare']],
    [stages[2], ['continuationLight', 'glassOpaqueShade', 'shadeLocalInternal']],
    [stages[3], ['continuationSolarLight', 'glassSolarShade', 'shadeSolarInternal']]]) {
    for (const helper of helpers) assert.equal(fn(compact.files[stage], helper), fn(canonical.files[stage], helper), helper);
  }
  const expand = fn(compact.files[stages[1]], 'glassMain');
  assert.match(expand, /resolveSceneHit\(leg\.ro, leg\.rd, 1\.0\)/);
  assert.match(expand, /leaf\.hit = resolved;/);
  assert.match(expand, /parents\[legIndex\]\.leaf = leaf/);
  assert.doesNotMatch(expand, /traceWaterSecondaryGeometry|waterMode|fresnel|rayCount|GlassContinuationParent/);
});

test('compose retains indexed stored path, Beer then atmosphere order, glow and weights', () => {
  const code = compact.files[stages[4]];
  const stored = fn(code, 'continuationComposeStored');
  const leg = fn(code, 'continuationComposeStoredLeg');
  assert.match(fn(code, 'glassMain'), /continuationComposeStored\(recordIndex\)/);
  assert.match(stored, /continuationComposeStoredLeg\(recordIndex, legIndex\) \* glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\]\.weight \* glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\]\.scale/);
  assert.match(stored, /glassStageRecords\[recordIndex\]\.base\.glint/);
  assert.match(stored, /applyGlow > 0\.5/);
  assert.match(leg, /attenuatePrimaryWater\(/);
  assert.match(leg, /addPathAtmosphere\(/);
  assert.ok(leg.indexOf('attenuatePrimaryWater') < leg.indexOf('addPathAtmosphere'));
  assert.doesNotMatch(leg + stored, /\.resolved\b|waterMode|waterAttenuation|leaves/);
  const hit = 'glassStageRecords[recordIndex].parents[legIndex].leaf.hit';
  assert.ok(leg.includes(`if (!(${hit}.t < 0.0) && glassStageRecords[recordIndex].base.legs[legIndex].reflectPolicy > 0.5 && ${hit}.isGravityBody < 0.5) {`));
  assert.ok(leg.includes(`color = attenuatePrimaryWater(glassStageRecords[recordIndex].base.legs[legIndex].ro, ${hit}, color);`));
  const canonical = fn(tiled(false).files[stages[4]], 'continuationComposeStoredLeg');
  const atmosphere = '  if (glassStageRecords[recordIndex].parents[legIndex].skipAtm < 0.5 && glassStageRecords[recordIndex].base.legs[legIndex].applyAtm > 0.5) {';
  assert.ok(canonical.includes(atmosphere));
  assert.ok(leg.includes(atmosphere));
  assert.equal(leg.slice(leg.indexOf(atmosphere)), canonical.slice(canonical.indexOf(atmosphere))
    .replaceAll('.parents[legIndex].resolved', '.parents[legIndex].leaf.hit'));
  assert.ok(leg.slice(leg.indexOf(atmosphere)).includes(`${hit}.t >= 0.0`));
  assert.ok(leg.slice(leg.indexOf(atmosphere)).includes(`${hit}.isGravityBody > 0.5`));
});

test('hit deduplication requires unique canonical parent and opaque-leaf identity markers', () => {
  const base = tiled(false);
  const file = stages[1];
  const canonical = fn(base.files[file], 'continuationExpand');
  assert.doesNotThrow(() => builder.compactOpaqueGlassTransport(base));
  for (const marker of ['  parent.resolved = resolved;', '    leaf.hit = resolved;']) {
    assert.equal(canonical.split(marker).length - 1, 1, marker);
    for (const replacement of ['', marker.replace('= resolved;', '= leg.hit;'), `${marker}\n${marker}`]) {
      const changed = { ...base, files: { ...base.files,
        [file]: base.files[file].replace(canonical, canonical.replace(marker, replacement)) } };
      assert.throws(() => builder.compactOpaqueGlassTransport(changed),
        /policy changed|Continuation policy changed/, `${marker} -> ${replacement}`);
    }
  }
});

test('opaque expand or composition policy changes cannot silently retain a stale compact implementation', () => {
  const base = tiled(false);
  const mutations = [
    ['glass-expand.wgsl', '  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {',
      '  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t < 0.0) {'],
    ['glass-compose.wgsl',
      '    color = attenuatePrimaryWater(glassStageRecords[recordIndex].base.legs[legIndex].ro, glassStageRecords[recordIndex].parents[legIndex].resolved, color);',
      '    color = attenuatePrimaryWater(glassStageRecords[recordIndex].base.legs[legIndex].ro, glassStageRecords[recordIndex].parents[legIndex].resolved, color) * 0.5;'],
  ];
  for (const [file, before, after] of mutations) {
    assert.ok(base.files[file].includes(before), before);
    const changed = { ...base, files: { ...base.files, [file]: base.files[file].replace(before, after) } };
    assert.throws(() => builder.compactOpaqueGlassTransport(changed), /policy changed|Continuation policy changed/);
  }
});

test('numeric fixture executes actual five entries over two distinct frames with omission controls', async () => {
  const fixture = await buildGlassCompactFixture();
  assert.deepEqual(fixture.strides, [3024, 1104]);
  assert.equal(fixture.width, 7);
  assert.equal(fixture.height, 3);
  assert.notDeepEqual(fixture.frames[0], fixture.frames[1]);
  assert.ok(fixture.omissions.length >= 2);
  for (const omit of fixture.omissions) {
    assert.equal(omit.length, 4);
    assert.notDeepEqual(omit, [0, 1, 2, 3, 4]);
  }
  for (const variant of fixture.shaders) {
    assert.equal(variant.length, 5);
    for (const source of variant) assert.match(source, /fn glassMain\(/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;

test('numeric comparison modules validate through Naga before GPU execution', {
  skip: !validator || !existsSync(validator),
}, async () => {
  for (const stages of (await buildGlassCompactFixture()).shaders) for (const input of stages) {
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

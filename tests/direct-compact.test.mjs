import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildDirectCompactFixture } from '../tools/direct-compact-fixture.mjs';

const { builder, ray, manifest, lightingBuilder, source } = await loadRayTransport('direct');
const graph = primaryWater => lightingBuilder.splitSolarVisibility(lightingBuilder.splitLightingStage(
  builder.createTiledDirectTransport(builder.generateDirectContinuations(source, { primaryWater })), 'direct'), 'direct');
const fn = (code, name) => builder.functionRange(code, name).text;

test('only explicitly water-free topology uses compact scratch; default and water graphs retain ABI', () => {
  for (const primaryWater of [true, undefined]) {
    const full = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, primaryWater });
    assert.equal(full.manifest.bytesPerPixel, 816);
    assert.doesNotMatch(full.files['direct-prepare.wgsl'], /DirectCompactPixel/);
  }
  const compact = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, primaryWater: false });
  assert.equal(compact.manifest.bytesPerPixel, 16);
  assert.equal(compact.manifest.recordType, 'DirectCompactPixel');
  const layout = compact.manifest.layouts.DirectCompactPixel;
  assert.equal(layout.stride, 16);
  assert.deepEqual(Object.fromEntries(layout.members.map(m => [m.name, m.offset])), { color: 0, solarVisibility: 12 });
  assert.equal(compact.manifest.memoryExamples[0].bytes, 128 * 128 * 16);
});

test('compaction is immutable and rejects full-water, raw and already compact graphs', () => {
  const input = graph(false), before = JSON.stringify(input);
  const compact = builder.compactOpaqueDirectTransport(input);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(Array.from(compact.manifest.stages), Array.from(input.manifest.stages));
  assert.deepEqual(compact.manifest.tileABI, input.manifest.tileABI);
  assert.throws(() => builder.compactOpaqueDirectTransport(graph(true)));
  assert.throws(() => builder.compactOpaqueDirectTransport(compact));
  assert.throws(() => builder.compactOpaqueDirectTransport(builder.generateDirectContinuations(source, { primaryWater: false })));
});

test('all compact stages retain target/tile/capacity bounds and immutable Gbuffer reconstruction', () => {
  const compact = manifest.buildDirectTransportWGSL(ray, { primaryWater: false, maxSpheres: 32 });
  for (const [name, code] of Object.entries(compact.files)) {
    const main = fn(code, 'directMain');
    for (const expression of ['let pixel = glassTilePixel(gid)', 'let recordIndex = glassTileRecordIndex(gid)',
      'recordIndex >= arrayLength(&directStageRecords)', 'let hit = loadPrimaryHit(pixel)',
      'let rd = proCameraRay(baseUv, vec2f(0.0), 0.0)']) assert.ok(main.includes(expression), `${name}: ${expression}`);
    assert.ok(main.indexOf('arrayLength') < main.indexOf('loadPrimaryHit'));
    assert.doesNotMatch(main, /parent|leaves|waterMode|directStagePrepare/);
  }
});

test('compact entries preserve sky/ring guards, full shadow flags, attenuation and scalar ownership', () => {
  const compact = manifest.buildDirectTransportWGSL(ray, { primaryWater: false, maxSpheres: 32 });
  const entries = Object.values(compact.files).map(code => fn(code, 'directMain'));
  assert.match(entries[0], /getPrimarySkyColor\(rd\)/);
  assert.match(entries[0], /hit\.isRing > 0\.5.*color = hit\.color/);
  assert.match(entries[0], /DirectCompactPixel\(color, 1\.0\)/);
  for (const entry of entries.slice(1, 4)) assert.match(entry, /if \(hit\.t < 0\.0 \|\| hit\.isRing > 0\.5\) \{ return; \}/);
  assert.match(entries[1], /shadeLocalInternal\(camPos, rd, hit, 1\.0, 1\.0\)/);
  assert.match(entries[2], /\.solarVisibility = shadeSolarVisibility\(camPos, rd, hit, 1\.0\)/);
  assert.match(entries[3], /shadeSolarInternal\(camPos, rd, hit, 1\.0, 1\.0, prior\.color, prior\.solarVisibility\)/);
  assert.match(entries[4], /attenuatePrimaryWater\(camPos, hit, directStageRecords\[recordIndex\]\.color\)/);
  assert.match(entries[4], /textureStore\(litColor, pixel, vec4f\(lit, 1\.0\)\)/);
  for (const name of ['shadeLocalInternal', 'shadeSolarVisibility', 'shadeSolarInternal']) {
    const file = Object.keys(compact.files).find(key => compact.files[key].includes(`fn ${name}(`));
    assert.equal(fn(compact.files[file], name), fn(graph(false).files[file], name));
  }
});

test('compact numeric fixture uses actual five-stage entries and two different reused-input frames', async () => {
  const fixture = await buildDirectCompactFixture();
  assert.deepEqual(fixture.strides, [816,16]);
  assert.equal(fixture.shaders.length, 2);
  for (const stages of fixture.shaders) {
    assert.equal(stages.length, 5);
    for (const shader of stages) assert.match(shader, /fn directMain\(/);
  }
  assert.equal(fixture.width, 7);
  assert.equal(fixture.height, 3);
  assert.notDeepEqual(fixture.frames[0], fixture.frames[1]);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('compact numeric fixture validates through Naga before real GPU execution', {
  skip: !validator || !existsSync(validator),
}, async () => {
  for (const stages of (await buildDirectCompactFixture()).shaders) for (const code of stages) {
    const checked = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  }
});

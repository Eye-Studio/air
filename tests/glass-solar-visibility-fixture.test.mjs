import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildGlassSolarVisibilityFixture, validateGlassSolarVisibilityFixture,
  writeGlassSolarVisibilityFixture } from '../tools/glass-solar-visibility-fixture.mjs';

const fixture = await buildGlassSolarVisibilityFixture();
const clone = value => JSON.parse(JSON.stringify(value));
const hash = code => createHash('sha256').update(code).digest('hex');

test('bounded fixture carries real full/dry ABI, Z12/Z3 dispatch and finite prior local HDR', () => {
  assert.equal(validateGlassSolarVisibilityFixture(fixture), true);
  assert.match(fixture.scope, /NOT production scene/);
  assert.match(fixture.scope, /Canonical Beer helper uses fixed absorption coefficients/);
  assert.deepEqual(fixture.variants.map(v => v.stride), [3024, 1104]);
  for (const v of fixture.variants) {
    assert.equal(v.dispatch[2], v.id === 'full' ? 12 : 3);
    assert.deepEqual(v.tile, [2, 1, 17, 2]);
    assert.equal(v.modules.length, 3);
    assert.ok(v.initial.length * 4 < 1024 * 1024);
    assert.equal(new Set(v.cases.map(c => c.name)).size, 16);
    assert.ok(v.cases.some(c => c.name === 'zero-visibility'));
    assert.ok(v.cases.some(c => c.name === 'cloud'));
    const values = new Float32Array(new Uint32Array(v.initial).buffer);
    assert.ok(v.colorWords.every(word => Number.isFinite(values[word])));
    assert.ok(v.colorWords.some(word => values[word] > 1));
    assert.ok(v.visibilityWords.every(word => values[word] === -.375));
    if (v.id === 'full') for (const name of ['water-sky', 'water-invalid', 'water-opaque-Beer']) {
      assert.ok(v.cases.some(c => c.water && c.name === name), name);
    }
  }
});

test('fixture contains exact production helpers and tiled entries, not rewritten entrypoints', async () => {
  const t = await loadRayTransport('glass');
  for (const v of fixture.variants) {
    const baseline = t.manifest.buildGlassTransportWGSL(t.ray, { maxSpheres: 32,
      primaryWater: v.id === 'full', pruneStageFunctions: false,
      glassSolarVisibilityStage: false, glassSkyStage: false });
    const split = t.lightingBuilder.splitGlassSolarVisibility(baseline);
    const sources = [baseline.files['glass-solar-lighting.wgsl'],
      split.files['glass-solar-visibility.wgsl'], split.files['glass-solar-lighting.wgsl']];
    for (const [index, module] of v.modules.entries()) for (const f of module.canonical) {
      assert.equal(f.text, t.builder.functionRange(sources[index], f.name).text);
      assert.equal(t.builder.functionRange(module.code, f.name).text, f.text);
    }
    assert.match(v.modules[0].code, /fn directionalShadow\(/);
    assert.doesNotMatch(v.modules[1].code, /\b(?:getSkyColor|sunAtmosphereColor|waterAttenuation|cloudOpticalDepth)\b/);
    assert.doesNotMatch(v.modules[2].code, /\bdirectionalShadow\b/);
    assert.match(v.modules[2].code, /leaf\.solarVisibility/);
  }
});

test('reachable resources are only fixture uniform, dimensions texture and real group2 scratch/tile', () => {
  for (const v of fixture.variants) for (const module of v.modules) {
    assert.deepEqual(module.bindings.map(b => [b.group, b.binding]), [[0, 0], [1, 0], [2, 0], [2, 1]]);
    assert.match(module.code, /@group\(2\) @binding\(1\) var<uniform> glassTile: GlassTileParams/);
    assert.match(module.code, new RegExp(`var<storage,read_write> glassStageRecords:array<${v.recordType}>`));
    assert.match(module.code, /textureDimensions\(gbufHit0\)/);
    assert.doesNotMatch(module.code, /textureStore|textureSample|atomic|var<workgroup>/);
  }
});

test('case/scenario metadata includes shadow-disabled, solar guards, cloud/night/city and water modes', () => {
  for (const v of fixture.variants) {
    assert.deepEqual(v.scenarios.map(s => s.id), ['solar-cloud-night', 'reflection-main-shadows-disabled',
      'sun-disabled', 'sun-intensity-threshold', 'atmosphere-disabled']);
    assert.ok(v.scenarios.every(s => s.uniform.length === 16 && s.uniform.every(Number.isFinite)));
    assert.equal(v.scenarios[1].uniform[2], .25);
    assert.equal(v.scenarios[2].uniform[8], 0);
    assert.equal(v.scenarios[3].uniform[7], .001);
    assert.equal(v.scenarios[4].uniform[10], 0);
    for (const name of ['MISS', 'unshaded', 'emission', 'zero-visibility', 'deep-night', 'city', 'cloud']) {
      assert.ok(v.cases.some(c => c.name === name), name);
    }
    assert.deepEqual(v.runs.poisonedProducer, [1, 'poison', 2]);
    assert.deepEqual(v.runs.omittedProducer, [2]);
    assert.deepEqual(v.runs.producerOnly, [1]);
  }
});

test('schema/source/resource/ownership/control mutations fail closed', () => {
  const mutations = [
    f => { f.variants[0].stride = 3008; },
    f => { f.variants[1].dispatch[2] = 12; },
    f => { f.variants[0].layouts.GlassContinuationLeaf.members.find(m => m.name === 'solarVisibility').offset = 152; },
    f => { f.variants[0].modules[1].code += '\n// mutation'; },
    f => { f.variants[0].modules[1].bindings.pop(); },
    f => { f.variants[0].visibilityWords[0] = f.variants[0].colorWords[0]; },
    f => { f.variants[0].cases = f.variants[0].cases.filter(c => c.name !== 'emission'); },
    f => { f.variants[0].runs.poisonedProducer = [1, 2]; },
    f => {
      const m = f.variants[0].modules[1];
      m.code = m.code.replace('@group(2) @binding(1)', '@group(2) @binding(3)'); m.sha256 = hash(m.code);
    },
    f => {
      const m = f.variants[0].modules[2];
      m.code = m.code.replace('leaf.solarVisibility)', '0.0)'); m.sha256 = hash(m.code);
    },
  ];
  for (const mutation of mutations) {
    const bad = clone(fixture); mutation(bad);
    assert.throws(() => validateGlassSolarVisibilityFixture(bad));
  }
  assert.throws(() => writeGlassSolarVisibilityFixture('tests/not-allowed.json', fixture), /Fresh .air-agents/);
});

test('buttonless browser harness parses and checks numeric, unowned fields and producer-consumption controls', () => {
  const html = readFileSync(new URL('./glass-solar-visibility-gpu.html', import.meta.url), 'utf8');
  const code = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  // Parse only. No browser, GPU or app process is started by this test.
  assert.doesNotThrow(() => new vm.Script(`(async()=>{${code}})`));
  assert.match(code, /unowned scratch write/);
  assert.match(code, /HDR mismatch/);
  assert.match(code, /negative control failed/);
  assert.match(code, /Visibility depends on prior poison/);
  assert.match(code, /device\.queue\.submit\(\[encoder\.finish\(\)\]\);[\s\S]*word \* 4/);
  assert.doesNotMatch(html, /<button|requestAnimationFrame|setInterval/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('optional Naga checks all six numeric fixture modules, not GPU acceptance', {
  skip: !validator || !existsSync(validator),
}, () => {
  for (const v of fixture.variants) for (const module of v.modules) {
    const result = spawnSync(validator, [], { input: module.code, encoding: 'utf8',
      windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${v.id}/${module.id}: ${result.stdout}${result.stderr}`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyNightCityGuard } from '../tools/candidates/night-city-guard.mjs';
import { buildNightCityGuardFixture } from '../tools/night-city-guard-fixture.mjs';

const transport = await loadRayTransport('direct');
const canonical = transport.builder.functionRange(transport.source, 'shadeInternal').text;
const fixture = await buildNightCityGuardFixture();

test('exact canonical city guard fails closed for mutated, duplicated or already guarded blocks', () => {
  const candidate = applyNightCityGuard(canonical);
  assert.match(candidate, /if \(nightSide != 0\.0 && cityView != 0\.0\)/);
  for (const mutated of [canonical.replace('cityView * 5.5', 'cityView * 5.6'),
    canonical.replace('sampleNightTexture(hit.normal)', 'sampleNightTexture(-hit.normal)'),
    canonical + canonical, candidate]) assert.throws(() => applyNightCityGuard(mutated), /policy changed or duplicated/);
  assert.throws(() => applyNightCityGuard(null), TypeError);
  assert.equal(applyNightCityGuard(canonical.replace(/\n/g, '\r\n')), candidate);
  assert.equal(candidate.slice(0, candidate.indexOf('    let cityView =')),
    canonical.slice(0, canonical.indexOf('    let cityLights =')));
});

test('numeric modules contain actual full canonical shadeInternal, solar units and night contribution', () => {
  const [reference, candidate] = fixture.shaders;
  assert.ok(reference.includes(canonical));
  assert.ok(candidate.includes(applyNightCityGuard(canonical)));
  assert.ok(reference.includes(transport.ray.createSolarUnitsWGSL()));
  for (const shader of fixture.shaders) {
    assert.match(shader, /outCol = outCol \* mix\(1\.0, 0\.18, deepNight\)/);
    assert.match(shader, /cityMask \* nightSide \* cityView \* 5\.5/);
    assert.match(shader, /return row\.textureGround\.xyz/);
    assert.match(shader, /atomicAdd\(&output\[rowIndex \* 8u \+ 3u\], 1u\)/);
    assert.match(shader, /@workgroup_size\(64, 1, 1\)/);
    assert.doesNotMatch(shader, /atomicStore\(&output\[rowIndex \* 8u \+ [567]u\]/);
  }
});

test('real texture numeric and cost variants retain exact canonical sampling and output ABI', () => {
  const sample = transport.builder.functionRange(transport.source, 'sampleNightTexture').text;
  const atomic = '  atomicAdd(&output[rowIndex * 8u + 3u], 1u);\n';
  assert.equal(fixture.meta.sampleNightSourceSHA256, createHash('sha256').update(sample).digest('hex'));
  assert.equal(fixture.realTextureShaders.length, 2);
  assert.equal(fixture.costShaders.length, 2);
  for (let arm = 0; arm < 2; arm++) {
    const numeric = fixture.realTextureShaders[arm], cost = fixture.costShaders[arm];
    const sampled = transport.builder.functionRange(numeric, 'sampleNightTexture').text;
    assert.equal(sampled.replace(atomic, ''), sample);
    assert.equal(transport.builder.functionRange(cost, 'sampleNightTexture').text, sample);
    assert.equal((numeric.match(/\batomicAdd\s*\(/g) || []).length, 1);
    assert.doesNotMatch(cost, /\batomicAdd\s*\(/);
    assert.equal(cost, numeric.replace(atomic, ''));
    for (const shader of [numeric, cost]) {
      assert.match(shader, /@group\(0\) @binding\(2\) var nightTexture: texture_2d<f32>/);
      assert.match(shader, /@group\(0\) @binding\(3\) var groundSampler: sampler/);
      assert.doesNotMatch(shader, /return row\.textureGround\.xyz/);
      assert.ok(shader.includes(arm ? applyNightCityGuard(canonical) : canonical));
      assert.equal(transport.builder.functionRange(shader, 'main').text,
        transport.builder.functionRange(fixture.shaders[arm], 'main').text);
    }
  }
  assert.deepEqual(fixture.meta.realTextureExtraBindings.map(b => [b.group, b.binding]), [[0, 2], [0, 3]]);
  assert.match(fixture.meta.costOutputContract, /NOT a lookup count/);
});

test('runner ABI and f32 boundary rows preserve signed zero, tiny positive gates and all surface classes', () => {
  assert.equal(fixture.entry, 'main');
  assert.equal(fixture.outputWordsPerRow, 8);
  assert.equal(fixture.count, 2880);
  assert.equal(fixture.inputs.length, fixture.count * 32);
  assert.equal(fixture.cases.length, fixture.count);
  assert.equal(fixture.shaders.length, 2);
  const words = Uint32Array.from(fixture.inputs), floats = new Float32Array(words.buffer);
  assert.ok([...floats].every(Number.isFinite));
  assert.ok(fixture.inputs.includes(0x80000000));
  for (const height of [50000, 180000]) assert.ok(fixture.cases.some(c => c.height === height));
  for (const dot of [-.08, .12, 0, -1, 1]) assert.ok(fixture.cases.some(c => c.ndotl === Math.fround(dot)));
  for (const kind of ['gravity', 'other', 'emissive', 'emission-threshold', 'character']) {
    assert.ok(fixture.cases.some(c => c.kind === kind));
  }
  let skipped = 0, retained = 0, tiny = 0;
  fixture.cases.forEach((c, i) => {
    const ref = fixture.expectedLookup[0][i], candidate = fixture.expectedLookup[1][i];
    assert.equal(ref, Number(c.kind !== 'other' && c.kind !== 'emissive'));
    assert.equal(candidate, Number(Boolean(ref && c.cityView !== 0 && c.nightSide !== 0)));
    if (ref && !candidate) skipped++;
    if (candidate) retained++;
    if (candidate && c.cityView > 0 && c.cityView < 1e-10) tiny++;
    assert.ok(floats[i * 32 + 20] > 0 && floats[i * 32 + 21] > 0 && floats[i * 32 + 22] > 0);
  });
  assert.ok(skipped > 0 && retained > 0 && tiny > 0);
  assert.equal(JSON.parse(JSON.stringify(fixture)).inputs[0], 0x80000000);
  assert.deepEqual(fixture.meta.bindings.map(b => [b.group, b.binding]), [[0, 0], [0, 1]]);
});

const defaultValidator = fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || defaultValidator;
test('all six stub/real-texture/cost modules pass established Naga validator (not GPU execution)', {
  skip: !existsSync(validator) && 'Local Naga validation host unavailable',
}, () => {
  for (const shader of [...fixture.shaders, ...fixture.realTextureShaders, ...fixture.costShaders]) {
    const checked = spawnSync(validator, [], { input: shader, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  }
});

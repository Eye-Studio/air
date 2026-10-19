import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { functionRange, buildCharacterEmitterWeightFixture, buildCharacterEmitterFailureFixture, characterEmitterCases, emitterWeightOracle,
  extractCharacterEmitterHelpers, legacyWeightF32, legacyWeight, legacyFraction } from '../tools/character-emitter-weight-fixture.mjs';

test('f64 Simpson oracle converges across actual f32 corpus including tiny weights', () => {
  for (const c of characterEmitterCases()) {
    const coarse = emitterWeightOracle(c, 1024), fine = emitterWeightOracle(c, 8192);
    assert.ok(Number.isFinite(fine) && fine >= 0, c.name);
    if (c.interval[0] === c.interval[1]) assert.equal(fine, 0);
    else {
      assert.ok(fine > 0, c.name);
      assert.ok(Math.abs(coarse / fine - 1) < 2e-10, c.name);
    }
  }
  assert.throws(() => emitterWeightOracle({ x0: -1, lineLength: 2, distance: 1e-9, interval: [0, 1] }), /Narrow/);
});

test('fixture extracts all three exact production VM factory helpers and hashes their bytes', () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8'), context);
  const source = context.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
  const actual = extractCharacterEmitterHelpers(), fixture = buildCharacterEmitterWeightFixture();
  for (const [key, name] of [['angle', 'characterEmitterAngle'], ['weight', 'characterEmitterWeight'], ['fraction', 'characterEmitterWeightFraction']]) {
    assert.equal(actual[key], functionRange(source, name).text);
    assert.equal(functionRange(fixture.shader, name).text, actual[key]);
  }
  assert.equal(fixture.helperSha256, createHash('sha256')
    .update([actual.angle, actual.weight, actual.fraction].join('\n')).digest('hex'));
  assert.match(actual.weight, /return characterEmitterAngle\(/);
});

test('CPU f32 old subtraction cancels and old floor falsely clears valid full occlusion', () => {
  const cases = characterEmitterCases();
  for (const prefix of ['distant/1/full', 'tiny-angle/1/full', 'sub-floor-weight/1/full']) {
    const c = cases.find(c => c.name === prefix);
    assert.ok(emitterWeightOracle(c) > 0);
    assert.equal(legacyWeightF32(c), 0, prefix);
  }
  const c = cases.find(c => c.name === 'sub-floor-weight/1/full');
  const total = emitterWeightOracle(c);
  assert.ok(total < 1e-20);
  assert.ok(1 - total / Math.max(total, 1e-20) > .999999);
});

test('probe ABI, dimensionless expectations and negative control stay independent', () => {
  const positive = buildCharacterEmitterWeightFixture();
  const negative = buildCharacterEmitterWeightFixture(undefined, { legacyNegative: true });
  assert.equal(positive.format, 'direct-continuation-probe-v2');
  assert.equal(positive.input_stride, 352); assert.equal(positive.record_stride, 816);
  assert.equal(positive.inputs.length, positive.names.length * 88);
  assert.equal(positive.names.length, 201);
  // Preserve the independent corpus/oracle bytes across production math changes.
  assert.equal(createHash('sha256').update(JSON.stringify({ inputs: positive.inputs,
    expected: positive.expected, names: positive.names, oracleWeights: positive.oracleWeights }))
    .digest('hex'), 'ae473954c57a7ffbcaa44b1e3c39f4cee2fefd435fa644d97eb070cc1b4e3e5b');
  assert.deepEqual(negative.inputs, positive.inputs);
  assert.deepEqual(negative.expected, positive.expected);
  assert.deepEqual(negative.oracleWeights, positive.oracleWeights);
  assert.notEqual(negative.shaderSha256, positive.shaderSha256);
  assert.equal(functionRange(negative.shader, 'characterEmitterWeight').text, legacyWeight);
  assert.equal(functionRange(negative.shader, 'characterEmitterWeightFraction').text, legacyFraction);
  assert.equal(functionRange(negative.shader, 'characterEmitterAngle').text,
    functionRange(positive.shader, 'characterEmitterAngle').text);
  assert.match(positive.shader, /w\/c.interval.z/);
  assert.match(positive.shader, /1.0-characterEmitterWeightFraction\(total,total\)/);
  positive.names.forEach((name, i) => {
    assert.deepEqual(positive.inputs.slice(i * 88 + 8, i * 88 + 12), positive.expected[i].map(Math.fround));
    if (name.startsWith('invalid/')) assert.deepEqual(positive.expected[i], [-1, -1, -1, -1]);
    else if (name.endsWith('/full')) assert.deepEqual(positive.expected[i], [1, 0, 1, 0]);
    else if (name.endsWith('/zero')) assert.deepEqual(positive.expected[i], [0, 1, 0, 0]);
    else assert.ok(positive.expected[i][2] > 0 && positive.expected[i][2] < 1, name);
  });
  for (const name of ['seed', 'expand', 'lighting', 'compose', 'reference']) functionRange(positive.shader, name);
  assert.equal(functionRange(positive.shader, 'reference').text, functionRange(negative.shader, 'reference').text);
});

test('CLI writes fresh JSON exclusively and routes every control without silently ignoring flags', () => {
  const directory = mkdtempSync(join(tmpdir(), 'air-emitter-weight-'));
  const script = fileURLToPath(new URL('../tools/character-emitter-weight-fixture.mjs', import.meta.url));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const paths = [];
  try {
    const hashes = new Map();
    for (const flag of ['', '--legacy-negative', '--legacy-fraction-negative', '--failure-flow', '--failure-flow-negative']) {
      const output = join(directory, `${flag || 'positive'}.json`);
      const args = [script, root, output, ...(flag ? [flag] : [])];
      const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
      assert.equal(first.status, 0, first.stderr);
      paths.push(output);
      const bytes = readFileSync(output, 'utf8');
      const fixture = JSON.parse(bytes);
      hashes.set(flag, fixture.shaderSha256);
      if (flag.startsWith('--failure-flow')) {
        assert.equal(fixture.omitNumericGuard, flag.endsWith('-negative'));
      } else {
        assert.equal(fixture.legacyNegative, flag === '--legacy-negative');
        assert.equal(fixture.legacyFractionNegative, flag === '--legacy-fraction-negative');
      }
      const second = spawnSync(process.execPath, args, { encoding: 'utf8' });
      assert.notEqual(second.status, 0);
      assert.match(second.stderr, /EEXIST/);
      assert.equal(readFileSync(output, 'utf8'), bytes);
    }
    assert.equal(new Set(hashes.values()).size, hashes.size, 'every CLI control must change the actual shader');
  } finally {
    for (const path of paths) unlinkSync(path);
    rmdirSync(directory);
  }
});

test('fraction-only negative isolates the old floor without changing angle or oracle', () => {
  const good = buildCharacterEmitterWeightFixture();
  const bad = buildCharacterEmitterWeightFixture(undefined, { legacyFractionNegative: true });
  assert.deepEqual(bad.inputs, good.inputs);
  assert.deepEqual(bad.expected, good.expected);
  for (const name of ['characterEmitterAngle', 'characterEmitterWeight', 'reference']) {
    assert.equal(functionRange(bad.shader, name).text, functionRange(good.shader, name).text);
  }
  assert.equal(functionRange(bad.shader, 'characterEmitterWeightFraction').text, legacyFraction);
  assert.throws(() => buildCharacterEmitterWeightFixture(undefined, { legacyNegative: true, legacyFractionNegative: true }));
  assert.throws(() => buildCharacterEmitterWeightFixture(undefined, { legacyFractionNegative: 1 }));
});

test('failure-flow fixture transplants actual wrapper and reversibly removes only numeric guards', () => {
  const production = extractCharacterEmitterHelpers();
  assert.match(production.fast, /if \(fraction < 0.0\) \{ return -2.0; \}/);
  assert.match(production.fast, /if \(count == 16\) \{\s*return -1.0;/);
  const good = buildCharacterEmitterFailureFixture();
  const bad = buildCharacterEmitterFailureFixture({ omitNumericGuard: true });
  assert.equal(functionRange(good.shader, 'characterBvhLineVisibility').text, production.full);
  let restored = functionRange(bad.shader, 'characterBvhLineVisibility').text;
  assert.equal(bad.numericGuardEdits.length, 2);
  for (const { offset, removed } of [...bad.numericGuardEdits].reverse()) {
    restored = restored.slice(0, offset) + removed + restored.slice(offset);
  }
  assert.equal(restored, production.full);
  assert.match(production.full, /if \(fast < -1.5\) \{ return -1.0; \}/);
  assert.match(production.full, /else if \(value < -1.5\) \{\s*return -1.0;\s*\} else if \(interval/);
  assert.doesNotMatch(functionRange(bad.shader, 'characterBvhLineVisibility').text, /(?:fast|value) < -1.5/);
  assert.deepEqual(good.expected, [[-1, 1, 0, 0], [-1, 2, 0, 0], [1, 3, 0, 0], [1, 1, 0, 0]]);
  assert.deepEqual(bad.expected, good.expected);
  assert.deepEqual(bad.inputs, good.inputs);
  assert.equal(good.inputs.length, 4 * 88);
  assert.deepEqual(good.inputs.filter((_, i) => i % 88 === 0), [0, 1, 2, 3]);
  assert.equal(good.format, 'direct-continuation-probe-v2');
  assert.equal(good.input_stride, 352); assert.equal(good.record_stride, 816);
  for (const name of ['characterEmitterAngle', 'characterEmitterWeight', 'characterEmitterWeightFraction',
    'characterBvhLineVisibilityFast', 'characterBvhHit', 'reference']) {
    assert.equal(functionRange(good.shader, name).text, functionRange(bad.shader, name).text);
  }
  assert.match(functionRange(good.shader, 'characterBvhHit').text, /pointRayCount\+\+;\s*return -1.0;/);
  assert.match(good.shader, /vec3f\(-2.0,1.0,0.0\),vec3f\(2.0,1.0,0.0\)/);
  assert.notEqual(good.shaderSha256, bad.shaderSha256);
});

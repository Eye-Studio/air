import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { buildGlassMarkerStoreFixture, selectedGlassSource, extractOwnership } from '../tools/glass-marker-store-fixture.mjs';

const root = resolve(process.env.AIR_GLASS_MARKER_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url)));
const selected = await selectedGlassSource(root);
const positive = await buildGlassMarkerStoreFixture(root);
// Build independently from the selected root, not by mutating a cached positive packet.
const negative = await buildGlassMarkerStoreFixture(root, { omitMarker: true });

test('full production ABI matches the primary glass v2 probe protocol', () => {
  assert.equal(positive.format, 'glass-continuation-probe-v2');
  assert.equal(positive.input_stride, 480);
  assert.equal(positive.record_stride, 3024);
  assert.equal(positive.inputs.length, positive.expected.length * 120);
  assert.equal(positive.semanticBaseWords, 100);
  // The formerly padding-only visibility word is now owned in all twelve leaves.
  assert.equal(positive.semanticParentWords, 465);
  assert.match(positive.shader, /glassStageRecords: array<GlassContinuationPixel>/);
  assert.doesNotMatch(positive.shader, /FixtureRecord/);
  assert.ok(JSON.stringify(positive).length < 4 * 1024 * 1024);
  assert.ok(positive.shader.length < 1024 * 1024);
});

test('producer body and guard-before-aggregate consumers come from this root', () => {
  const policy = extractOwnership(selected);
  assert.ok(positive.shader.includes(policy.tail));
  for (const body of Object.values(policy.consumers)) {
    assert.ok(positive.shader.includes(body.replaceAll('textureDimensions(gbufHit0)', 'fixtureDimensions()')));
  }
  assert.ok(positive.shader.includes(policy.composeGuard));
  assert.match(positive.shader, /0x7fc01234u/);
  assert.match(positive.shader, /0x42f60000u/);
  assert.match(positive.scope, /padding is not owned or checked/);
});

test('reuse cases cover hit/ring thresholds, initial inactivity and changed leg counts', () => {
  const phases = positive.phases.flat();
  assert.ok(phases.some(([t, r]) => t === 0 && r > .5));
  assert.ok(phases.some(([t, r]) => t < 0 && r > .5));
  for (const ring of [.499999, .5, .500001]) assert.ok(phases.some(p => p[1] === ring));
  assert.deepEqual(positive.phases[0].filter(([t, r]) => t >= 0 && r > .5).map(p => p[2]), [3, 1, 2]);
  assert.ok(positive.phases.some(p => p[0][0] < 0));
  assert.equal((positive.shader.match(/let before\d+=bitcast<u32>/g) || []).length, 565);
  assert.equal((positive.shader.match(/else \{ if\(bitcast<u32>/g) || []).length, 100);
});

test('omitted-marker negative retains zero-failure oracle and differs only at the store', () => {
  assert.deepEqual(negative.expected, positive.expected);
  assert.deepEqual(negative.inputs, positive.inputs);
  assert.deepEqual(negative.sourceSha256, positive.sourceSha256);
  assert.notEqual(negative.shaderSha256, positive.shaderSha256);
  assert.equal(negative.shader, positive.shader.replace('glassStageRecords[recordIndex].base.isGlass = 0.0;', ''));
  // Independent policy reasoning: stale 1.0 cannot equal the oracle's required 0 bits.
  let stale = 0;
  let omissionsCaught = 0;
  for (const [t, ring] of positive.phases[0]) {
    if (t >= 0 && ring > .5) stale = 1;
    else if (stale !== 0) omissionsCaught++;
  }
  assert.equal(omissionsCaught, 2);
});

function withEntryMutation(file, mutate) {
  return { ...selected, result: { ...selected.result, files: {
    ...selected.result.files, [file]: mutate(selected.result.files[file]),
  } } };
}

test('unsupported producer/consumer policies and ABI fail closed', () => {
  for (const [from, to] of [['base.isGlass = 0.0;', 'base.isGlass = 1.0;'],
    ['hit.isRing > 0.5', 'hit.isRing >= 0.5'], ['hit.t >= 0.0', 'hit.t > 0.0']]) {
    assert.throws(() => extractOwnership(withEntryMutation('glass-prepare.wgsl', s => s.replace(from, to))), /Unsupported prepare/);
  }
  for (const file of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    assert.throws(() => extractOwnership(withEntryMutation(file, s => s.replace('base.isGlass < 0.5', 'base.isGlass <= 0.5'))), /Unsupported consumer/);
    assert.throws(() => extractOwnership(withEntryMutation(file, s => s.replace(
      '  if (glassStageRecords[recordIndex].base.isGlass < 0.5)',
      '  let eagerRecord = glassStageRecords[recordIndex];\n  if (glassStageRecords[recordIndex].base.isGlass < 0.5)',
    ))), /Unsupported consumer/);
  }
  assert.throws(() => extractOwnership(withEntryMutation('glass-compose.wgsl', s => s.replace('base.isGlass > 0.5', 'base.isGlass >= 0.5'))), /Unsupported compose/);
  assert.throws(() => extractOwnership(withEntryMutation('glass-compose.wgsl', s => s.replace(
    '  if (glassStageRecords[recordIndex].base.isGlass > 0.5)',
    '  let eagerRecord = glassStageRecords[recordIndex];\n  if (glassStageRecords[recordIndex].base.isGlass > 0.5)',
  ))), /Unsupported compose/);
  const result = structuredClone(selected.result);
  result.manifest.layouts.GlassStagePixel.stride = 544;
  assert.throws(() => extractOwnership({ ...selected, result }), /Unsupported glass ABI/);
});

test('GPU positive passes and independently executed omitted-marker control fails the oracle', {
  skip: !process.env.AIR_GLASS_MARKER_GPU_PROBE,
}, async () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'air-glass-marker-'));
  const paths = [];
  try {
    for (const omitMarker of [false, true]) {
      const fixture = await buildGlassMarkerStoreFixture(root, { omitMarker });
      const path = resolve(directory, omitMarker ? 'negative.json' : 'positive.json');
      writeFileSync(path, JSON.stringify(fixture), { flag: 'wx' });
      paths.push(path);
      const env = { ...process.env };
      delete env.AIR_CONTINUATION_CAPTURE;
      const run = spawnSync(resolve(process.env.AIR_GLASS_MARKER_GPU_PROBE), [path], {
        encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024,
        env,
      });
      assert.ifError(run.error);
      const output = run.stdout + run.stderr;
      if (!omitMarker) {
        assert.equal(run.status, 0, output);
        assert.match(output, /PASS:/);
      } else {
        assert.equal(run.status, 1, output);
        assert.match(output, /component 0, staged\/expected: actual=/);
        assert.doesNotMatch(output, /shader.*error|pipeline.*error|nonfinite input/i);
      }
    }
  } finally {
    for (const path of paths) unlinkSync(path);
    rmdirSync(directory);
  }
});

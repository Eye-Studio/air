import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { selectedTransportSource } from '../tools/glass-marker-store-fixture.mjs';
import { buildDirectBaseStoreFixture, directBasePolicy } from '../tools/direct-base-store-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const selected = await selectedTransportSource(root, 'direct');
const positive = await buildDirectBaseStoreFixture(root);

test('actual 816-byte ABI and v2 protocol preserve complete source provenance', () => {
  assert.equal(positive.format, 'direct-continuation-probe-v2');
  assert.equal(positive.input_stride, 352);
  assert.equal(positive.record_stride, 816);
  assert.equal(positive.inputs.length, 88 * positive.expected.length);
  assert.equal(positive.baseOwnedNonwaterWords, 12);
  assert.ok(positive.sourceSha256['shaders/webgpu/ray-direct-transport-builder.js']);
  assert.match(positive.shader, /directStageRecords:array<DirectContinuationPixel>/);
  assert.ok(positive.shader.length < 1024 * 1024);
  assert.match(positive.scope, /not physical optics, speed/);
});

test('fixture uses actual stores, consumer entries and Beer helper with poisoned reuse', () => {
  const policy = directBasePolicy(selected);
  assert.ok(positive.shader.includes(policy.stores));
  assert.ok(positive.shader.includes(selected.builder.functionRange(selected.source, 'attenuatePrimaryWater').text));
  assert.match(positive.shader, /0x7fc01234u/);
  assert.match(positive.shader, /0x42f60000u/);
  assert.match(positive.shader, /bitcast<vec3u>\(actualColor\)/);
  for (const mode of [0, 1, 2, 3]) assert.ok(positive.phases.flat().includes(mode));
  assert.deepEqual(positive.phases[0], [3, 1, 0, 2, 1, 3]);
});

test('independent omission controls retain the same zero-failure oracle and source', async () => {
  for (const omitField of ['primaryHit.t', 'modeWater', 'camPos']) {
    const negative = await buildDirectBaseStoreFixture(root, { omitField });
    assert.deepEqual(negative.expected, positive.expected);
    assert.deepEqual(negative.inputs, positive.inputs);
    assert.deepEqual(negative.sourceSha256, positive.sourceSha256);
    const line = `    directStageRecords[recordIndex].base.${omitField} = prepared.base.${omitField};`;
    assert.equal(negative.shader, positive.shader.replace(line, ''));
  }
  await assert.rejects(buildDirectBaseStoreFixture(root, { omitField: 'rd' }), /Unsupported negative/);
});

test('missing required stores, water ownership or mismatched ABI fail closed', () => {
  const mutate = (from, to) => ({ ...selected, result: { ...selected.result, files: {
    ...selected.result.files, 'direct-prepare.wgsl': selected.result.files['direct-prepare.wgsl'].replace(from, to),
  } } });
  assert.throws(() => directBasePolicy(mutate('base.primaryHit.t = prepared.base.primaryHit.t;', '')), /Missing consumed/);
  assert.throws(() => directBasePolicy(mutate('base = prepared.base;', 'base = DirectStageBase();')), /water full-base/);
  const result = structuredClone(selected.result);
  result.manifest.layouts.DirectStageBase.stride = 176;
  assert.throws(() => directBasePolicy({ ...selected, result }), /Unsupported direct ABI/);
});

test('actual GPU ownership passes and every omitted consumed field fails after compilation', {
  skip: !process.env.AIR_DIRECT_BASE_GPU_PROBE,
}, async () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'air-direct-base-'));
  const paths = [];
  try {
    for (const omitField of [null, 'primaryHit.t', 'modeWater', 'camPos']) {
      const fixture = await buildDirectBaseStoreFixture(root, { omitField });
      const path = resolve(directory, `${omitField ?? 'positive'}.json`);
      writeFileSync(path, JSON.stringify(fixture), { flag: 'wx' }); paths.push(path);
      const env = { ...process.env }; delete env.AIR_CONTINUATION_CAPTURE;
      const run = spawnSync(resolve(process.env.AIR_DIRECT_BASE_GPU_PROBE), [path], {
        encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024, env,
      });
      assert.ifError(run.error);
      const output = run.stdout + run.stderr;
      assert.equal(run.status, omitField === null ? 0 : 1, output);
      assert.match(output, omitField === null ? /PASS:/ : /component 0, staged\/expected: actual=/);
      assert.doesNotMatch(output, /shader.*error|pipeline.*error|nonfinite input/i);
    }
  } finally {
    for (const path of paths) unlinkSync(path);
    rmdirSync(directory);
  }
});

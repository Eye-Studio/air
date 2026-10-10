import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildWaterWavePairedFixture } from '../tools/water-wave-paired-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
test('paired water fixture loads both actual generators and pins finite probe ABI', () => {
  const fixture = buildWaterWavePairedFixture(root, root);
  assert.equal(fixture.names.length, 288);
  assert.equal(fixture.inputs.length, 288 * 88);
  assert.ok(fixture.inputs.every(Number.isFinite));
  assert.equal(fixture.input_stride, 352);
  assert.equal(fixture.record_stride, 816);
  assert.deepEqual(fixture.baselineSourceSha256, fixture.candidateSourceSha256);
  assert.match(fixture.shader, /fn baseline_intersectWaterSurface/);
  assert.match(fixture.shader, /fn candidate_intersectWaterSurface/);
  assert.match(fixture.shader, /bitcast<vec4u>\(a\)!=bitcast<vec4u>\(b\)/);
  assert.ok(fixture.names.some(n => n.startsWith('grazing-')));
  assert.ok(fixture.names.some(n => n.startsWith('underwater-up-')));
  assert.match(fixture.shader, /let prepared=candidate_waterWaveSamplePrepared/);
  assert.match(fixture.shader, /delta<=vec3f\(1.0e-7\)/);
  assert.ok(fixture.names.some(n => n.includes('-wind20-')));
});
test('GPU paired baseline and candidate pass, corrupted normal fails after compilation', {
  skip: !(process.env.AIR_WATER_WAVE_GPU_PROBE && process.env.AIR_WATER_WAVE_BASELINE_ROOT),
}, () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'air-wave-paired-'));
  try {
    for (const perturbNormal of [false, true]) {
      const fixture = buildWaterWavePairedFixture(process.env.AIR_WATER_WAVE_BASELINE_ROOT, root, { perturbNormal });
      assert.notDeepEqual(fixture.baselineSourceSha256, fixture.candidateSourceSha256);
      const path = resolve(directory, `${perturbNormal ? 'negative' : 'positive'}.json`);
      writeFileSync(path, JSON.stringify(fixture), { flag: 'wx' });
      const env = { ...process.env }; delete env.AIR_CONTINUATION_CAPTURE;
      const run = spawnSync(resolve(process.env.AIR_WATER_WAVE_GPU_PROBE), [path], { encoding: 'utf8', timeout: 120000, env });
      assert.ifError(run.error);
      assert.equal(run.status, perturbNormal ? 1 : 0, run.stdout + run.stderr);
      assert.match(run.stderr, /pipeline=reference ready/);
      assert.match(run.stdout + run.stderr, perturbNormal ? /component 0, staged\/expected/ : /PASS: 288/);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('independent normal corruption keeps source and oracle identical', () => {
  const a = buildWaterWavePairedFixture(root, root);
  const b = buildWaterWavePairedFixture(root, root, { perturbNormal: true });
  assert.deepEqual(a.inputs, b.inputs);
  assert.deepEqual(a.expected, b.expected);
  assert.deepEqual(a.candidateSourceSha256, b.candidateSourceSha256);
  assert.equal(b.shader, a.shader.replace(' \n if(any(bitcast<vec4u>', ' b.y+=0.01;\n if(any(bitcast<vec4u>'));
});

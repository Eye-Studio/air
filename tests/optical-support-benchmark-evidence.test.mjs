import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../docs/evidence/optical-support-fusion-cpu-20261108/', import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');
const normalized = b => b.toString().replaceAll('\r\n', '\n');

test('support CPU A/B/A receipt authenticates actual sources/fixture and derives bounded component-only gain', async () => {
  const report = JSON.parse(await readFile(new URL('report.json', root)));
  const before = await readFile(new URL('baseline-source.mjs.txt', root)), after = await readFile(new URL('candidate-source.mjs.txt', root));
  assert.equal(sha(before), report.baselineSourceSha256); assert.equal(sha(after), report.candidateSourceSha256);
  assert.equal(normalized(after), normalized(await readFile(new URL('../engine/render/optical-scene-support.mjs', import.meta.url))));
  assert.equal(normalized(await readFile(new URL('tool-source.mjs.txt', root))),
    normalized(await readFile(new URL('../tools/benchmark-optical-support.mjs', import.meta.url))));
  const indexBytes = await readFile(new URL('../docs/evidence/optical-lab-motion-qualified-20261108/index.json', import.meta.url));
  assert.equal(sha(indexBytes), report.inputIndexSha256);
  const index = JSON.parse(indexBytes);
  assert.equal(index.sources['engine/render/optical-scene-support.mjs'].sha256, report.baselineSourceSha256);
  assert.equal(report.vertices, 65691); assert.equal(report.triangles, 94800);
  const medians = {};
  for (const name of ['beforeA', 'candidate', 'beforeB']) {
    const samples = report.samples[name]; assert.equal(samples.length, 64);
    assert.ok(samples.every(v => Number.isFinite(v) && v > 0 && v < 30000));
    medians[name] = samples.toSorted((a, b) => a - b)[32];
    assert.equal(medians[name], report.medians[name]);
  }
  const reference = (medians.beforeA + medians.beforeB) / 2;
  const drift = Math.abs(medians.beforeB - medians.beforeA) / reference;
  assert.equal(report.baselineDrift, drift);
  assert.equal(report.improvement, 1 - medians.candidate / reference);
  assert.equal(report.cpuComponentAccepted, drift <= .1 && medians.candidate < reference * .95);
  assert.equal(report.cpuComponentAccepted, true);
  assert.equal(report.gamePerformanceAccepted, false); assert.equal(report.qualityAccepted, false);
  assert.match(report.scope, /excludes pose producer\/BVH\/GPU\/app work/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildSpecularBodyQueryBufferFixture } from '../tools/specular-body-query-buffer-fixture.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
test('recorded actual WebGPU gate matches current fixture and meaningful negative controls', async () => {
  const fixture = await buildSpecularBodyQueryBufferFixture();
  const report = JSON.parse(await readFile(new URL('../docs/evidence/specular-body-query-2026-11-03/buffer-report-v2.json', import.meta.url)));
  assert.equal(report.status, 'PASS');
  assert.deepEqual(report.errors, []);
  assert.equal(report.fixtureSHA256, sha(JSON.stringify(fixture)));
  assert.equal(report.adapter.vendor, 'nvidia');
  assert.equal(report.records, fixture.width*fixture.height*fixture.frames.length);
  assert.equal(report.words, report.records*fixture.stride/4);
  assert.equal(report.activeRecords, fixture.frames.reduce((n,f)=>n+f.acceptedRows.length,0));
  assert.equal(report.inactiveRecords, report.records-report.activeRecords);
  assert.ok(report.activeRecords > 0 && report.inactiveRecords > 0);
  assert.deepEqual(report.histories, ['reset','retainedLeaf']);
  assert.equal(report.totalComparedWords, report.words*2);
  for (const [name, code] of Object.entries(fixture.shaders)) assert.equal(report.compile[name].sha256, sha(code));
  for (const history of report.histories) {
    const result = report.results[history];
    assert.equal(result.baseline.sha256, result.split.sha256);
    assert.equal(result.split.differentWords, 0);
    for (const name of ['omitted','reordered']) {
      assert.notEqual(result[name].sha256, result.baseline.sha256);
      assert.ok(result[name].differentWords > 0);
      assert.equal(result[name].meaningfulWitnessesPerFrame.length, fixture.frames.length);
      assert.ok(result[name].meaningfulWitnessesPerFrame.every(n=>n>0));
    }
  }
});

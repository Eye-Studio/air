import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../docs/evidence/point-sky-frontend-naga-20261109/', import.meta.url);
const report = JSON.parse(await readFile(new URL('report.json', root)));

test('actual controller preparation retains five Naga-validated source modules without a GPU claim', async () => {
  assert.match(report.scope, /no GPU device, pipeline validation, dispatch, image or FPS/);
  assert.deepEqual(report.records.map(r => r.entryPoint), ['pointSkyFirstGatherMain', 'bodyQueryMain',
    'pointSkyVolumeGatherMain', 'pointSkyResolveMain', 'indirectMain']);
  for (const record of report.records) {
    const code = await readFile(new URL(record.name, root));
    assert.equal(code.length, record.bytes);
    assert.equal(createHash('sha256').update(code).digest('hex'), record.sha256);
    assert.match(record.naga, /PASS Naga; no GPU pipeline or dispatch executed/);
    assert.ok(Array.isArray(record.bindGroups));
  }
  assert.equal(report.records.at(-1).bindGroups.length, 3);
  assert.equal(report.records.at(-1).bindGroups[2].entries[1].buffer.minBindingSize, 80);
});

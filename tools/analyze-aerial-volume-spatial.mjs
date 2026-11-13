import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { analyzeAerialVolumeSpatial } from './helpers/aerial-volume-spatial-analysis.mjs';

assert.equal(process.argv.length, 3, 'Usage: node tools/analyze-aerial-volume-spatial.mjs <capture-root>');
const root = resolve(process.argv[2]), read = name => readFile(join(root, 'probe', name));
const report = JSON.parse(await read('aerial-reuse-snapshots.json'));
assert.equal(report.diagnosticOnly, true);
assert.deepEqual(report.errors, []); assert.deepEqual(report.diagnostics, []);
const expected = ['view-ground', 'view-horizon', 'sun-0-ground', 'sun-0-horizon', 'sun--5-horizon'];
assert.deepEqual(report.states.map(row => row.state.name), expected);
const source = (await read('aerial-diagnostic-resolve.wgsl')).toString('utf8');
assert.match(source, /@compute\s+@workgroup_size\(8,\s*8\)\s+fn atmosphereMain/);
const states = [];
for (const row of report.states) {
  const name = row.state.name;
  assert.equal(row.metadata.name, name);
  const metadata = JSON.parse(await read(`volume-snapshot-${name}.json`));
  assert.deepEqual(metadata, row.metadata);
  states.push(await analyzeAerialVolumeSpatial(metadata,
    resource => read(`volume-snapshot-${name}-${resource}.bin`)));
}
console.log(JSON.stringify({ diagnosticOnly: true, states,
  scope: 'Validated captured screen-space occupancy. 8x8 matches source workgroups; other tile shapes are spatial probes, not hardware subgroup mapping or timing attribution.' }, null, 2));

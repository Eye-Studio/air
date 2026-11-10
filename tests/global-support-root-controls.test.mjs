import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildRootControls, compareRootControls } from '../tools/global-support-root-controls-gpu.mjs';

const base = new URL('../docs/evidence/global-support-root-controls-20261110/', import.meta.url);
test('actual root-loop GPU controls preserve first-root/tangent cases and reject the unsafe step', async () => {
  const fixture = await buildRootControls(), report = JSON.parse(await readFile(new URL('report.json', base)));
  assert.equal(report.scope, fixture.scope); assert.deepEqual(report.errors, []);
  assert.equal(createHash('sha256').update(fixture.source).digest('hex'), report.sourceSha256);
  assert.equal(report.sourceSha256, '075cb309c5e6beb2d115d4e89453e7e869557bf688a298c23743a506f11d765f');
  for (const [name, source, accepted] of [['current', fixture.source, true],
    ['unsafe-small-global-rate', fixture.mutant, false]]) {
    assert.equal(await readFile(new URL(name + '.wgsl', base), 'utf8'), source);
    const bytes = await readFile(new URL(name + '.bin', base)); assert.equal(bytes.length, 256);
    const values = Array.from({ length: 64 }, (_, i) => bytes.readFloatLE(i * 4));
    assert.deepEqual(values, report.planes[name].values);
    assert.equal(compareRootControls(values), accepted); assert.equal(report.planes[name].matches, accepted);
  }
  assert.equal(compareRootControls(new Array(64).fill(0)), false);
  assert.equal(compareRootControls(new Array(64).fill(NaN)), false);
});

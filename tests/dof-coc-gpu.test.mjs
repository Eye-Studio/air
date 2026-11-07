import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildDofCocGpuFixture } from '../tools/dof-coc-gpu.mjs';
import { compareIndirectEnergyGpu } from '../tools/indirect-energy-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildDofCocGpuFixture();
const base = new URL('../docs/evidence/dof-coc-gpu-20261107/', import.meta.url);

test('GPU fixture uses exact shared thin-lens radius and retains actual readbacks', async () => {
  const { ray, builder } = await loadRayTransport('glass');
  assert.equal(builder.functionRange(fixture.source, 'thinLensCocRadius').text,
    builder.functionRange(ray.createRayFocusMetadataWGSL(), 'thinLensCocRadius').text);
  const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));
  assert.equal(report.sourceSha256, createHash('sha256').update(fixture.source).digest('hex'));
  assert.deepEqual(report.expected, fixture.expected);
  assert.deepEqual(report.errors, []);
  for (const [name, source] of [['current', fixture.source], ['old-coc-control', fixture.mutant]]) {
    assert.equal(readFileSync(new URL(`${name}.wgsl`, base), 'utf8'), source);
    const bytes = readFileSync(new URL(`${name}.bin`, base));
    assert.equal(bytes.length, 144);
    const values = Array.from(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset+bytes.byteLength)));
    assert.deepEqual(values, report.planes[name].values);
    assert.equal(compareIndirectEnergyGpu(values, fixture.expected), name === 'current');
  }
});

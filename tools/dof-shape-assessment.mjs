import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { scatterDofReference } from './dof-scatter-reference.mjs';
import { measureDofShape, assessDofShape } from './dof-shape-metrics.mjs';

export async function assessRetainedDofShape(directory) {
  assert.ok(isAbsolute(directory));
  const report = JSON.parse(await readFile(join(directory, 'report.json'), 'utf8'));
  const shader = await readFile(join(directory, 'gather.wgsl'));
  assert.equal(createHash('sha256').update(shader).digest('hex'), report.sourceSha256);
  assert.equal(report.executionPassed, true);
  const results = [], seen = new Set(), width = 64, height = 64, center = [30, 32];
  for (const result of report.results.filter(r => [8, 24].includes(r.radius) && !r.name.includes('mixed'))) {
    assert.ok(['near', 'far'].includes(result.kind) && [1, 2, 3].includes(result.mode));
    assert.equal(result.name, `${result.kind}-${result.radius}`);
    assert.equal(result.inputMass, 8); assert.equal(result.frames, result.mode === 2 ? 16 : 1);
    const key = `${result.name}-${result.mode}`; assert.ok(!seen.has(key)); seen.add(key);
    const values = new Float64Array(width * height), frames = [];
    for (let seed = 0; seed < result.frames; seed++) {
      const file = `${result.name}-${result.mode}-${seed}.bin.gz`, compressed = await readFile(join(directory, file));
      const raw = gunzipSync(compressed); assert.equal(raw.length, width * height * 8);
      for (let p = 0; p < values.length; p++) values[p] += decodeHalf(raw.readUInt16LE(p * 8)) / result.frames;
      frames.push({ file, sha256: createHash('sha256').update(compressed).digest('hex') });
    }
    const rgba = new Float64Array(width * height * 4), radii = new Float64Array(width * height).fill(result.radius);
    rgba[(center[1] * width + center[0]) * 4] = result.inputMass;
    const reference = scatterDofReference({ width, height, rgba, radii });
    results.push({ name: result.name, radius: result.radius, mode: result.mode, frameCount: result.frames, frames,
      ...assessDofShape(measureDofShape({ width, height, values, reference, center, radius: result.radius })) });
  }
  assert.equal(results.length, 12);
  return { sourceSha256: report.sourceSha256,
    scope: 'Shape assessment of retained isolated gather GPU readbacks against independent disc quadrature; not a new GPU run or game image',
    passed: results.every(r => r.passed), reference: '8x8 per-cell area quadrature, normalized uniform circular aperture',
    results };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, output] = process.argv.slice(2);
  assert.ok(isAbsolute(output));
  const report = await assessRetainedDofShape(directory);
  await writeFile(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ passed: report.passed, results: report.results.map(r => ({ name: r.name, mode: r.mode, passed: r.passed, ...r.metrics })) }));
}

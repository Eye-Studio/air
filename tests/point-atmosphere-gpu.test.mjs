import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildPointAtmosphereGpuFixture, comparePointAtmosphere } from '../tools/point-atmosphere-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildPointAtmosphereGpuFixture();
const base = new URL('../docs/evidence/point-atmosphere-gpu-20261107/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));

test('atmosphere fixture executes exact canonical and point-origin integration bodies', async () => {
  const { ray, builder } = await loadRayTransport('glass');
  const source = ray.createRayAtmosphereWGSL({ pointDiffuseSky: true });
  for (const name of ['atmosphereDensity', 'opticalDepthToSun', 'integrateAtmosphereSegment', 'integrateAtmosphereSegmentAt']) {
    assert.equal(builder.functionRange(fixture.source, name).text, builder.functionRange(source, name).text);
  }
  assert.match(fixture.source, /Controlled spherical geometry/);
  assert.equal(fixture.floatCount, 128);
});

test('retained GPU outputs match source and show camera-independent point radiance', () => {
  assert.equal(report.sourceSha256, createHash('sha256').update(fixture.source).digest('hex'));
  assert.deepEqual(report.errors, []);
  for (const [name, source] of [['current', fixture.source], ['camera-control', fixture.mutant]]) {
    assert.equal(readFileSync(new URL(`${name}.wgsl`, base), 'utf8'), source);
    const bytes = readFileSync(new URL(`${name}.bin`, base));
    assert.equal(bytes.length, 512);
    const values = Array.from(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
    assert.deepEqual(values, report.planes[name].values);
    assert.equal(comparePointAtmosphere(values), name === 'current');
  }
});

test('comparison rejects zero-only, nonfinite, alpha-only and mismatched-origin controls', () => {
  const current = report.planes.current.values;
  assert.ok(comparePointAtmosphere(current));
  assert.equal(comparePointAtmosphere(new Array(128).fill(0)), false);
  assert.equal(comparePointAtmosphere([]), false);
  for (const bad of [NaN, Infinity, -9876]) {
    const values = [...current]; values[4] = bad;
    assert.equal(comparePointAtmosphere(values), false);
  }
  const noRgbWitness = [...current];
  for (let i = 0; i < 8; i++) for (let c = 0; c < 3; c++) noRgbWitness[i * 16 + 8 + c] = noRgbWitness[i * 16 + c];
  assert.equal(comparePointAtmosphere(noRgbWitness), false);
});

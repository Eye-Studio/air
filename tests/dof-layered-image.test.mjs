import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildDofGatherImageFixture } from '../tools/dof-gather-image-gpu.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';

const base = new URL('../docs/evidence/dof-layered-image-20261107/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));

test('all exact layered shaders match the executed complete-chain receipt', async () => {
  const { ray } = await loadRayTransport('glass');
  const sources = { prefilter: ray.createRayDofLayerPrefilterWGSL(), reduce: ray.createRayDofReduceWGSL(),
    gather: ray.createRayDofGatherWGSL(), composite: ray.createRayDofCompositeWGSL() };
  for (const [name, source] of Object.entries(sources)) {
    assert.equal(readFileSync(new URL(name + '.wgsl', base), 'utf8'), source);
    assert.equal(createHash('sha256').update(source).digest('hex'), report.sourceSha256[name]);
  }
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.faintCoverageHdr, true); assert.equal(report.fractionalOriginalAlpha, .375);
  assert.equal((sources.prefilter.match(/texture_storage_2d</g) || []).length, 4);
  assert.match(sources.prefilter, /sourceDepth: texture_2d<f32>/);
  assert.match(sources.composite, /nearLayer.rgb \/ max\(nearLayer.a, 1\.0\)/);
  assert.match(sources.composite, /vec4f\(color, original.a\)/);
});

test('controlled inputs retain the old comparison scene, not an easier substitute', async () => {
  const fixture = await buildDofGatherImageFixture();
  assert.equal(report.width, fixture.width); assert.equal(report.height, fixture.height);
  assert.deepEqual(readFileSync(new URL('input-depth.bin', base)), Buffer.from(fixture.textures[0].data.buffer));
  const color = readFileSync(new URL('input-color.bin', base));
  for (const [i, expected] of fixture.textures[1].data.entries()) {
    assert.ok(Math.abs(decodeHalf(color.readUInt16LE(i * 2)) - expected) <= Math.max(1e-5, expected / 1024));
  }
});

test('retained panel pixels come from the complete real GPU readback', () => {
  const { width, height } = report, png = PNG.sync.read(readFileSync(new URL('layered-panels.png', base)));
  assert.equal(png.width, width * 12); assert.equal(png.height, height * 3);
  const inputs = readFileSync(new URL('input-color.bin', base));
  const panels = [inputs, ...[1, 2, 3].map(mode => readFileSync(new URL(`mode${mode}.bin`, base)))];
  for (const [mode, bytes] of panels.entries()) {
    assert.equal(bytes.length, width * height * 8);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 8;
      assert.equal(decodeHalf(bytes.readUInt16LE(offset + 6)), 1);
      for (let c = 0; c < 3; c++) {
        const value = decodeHalf(bytes.readUInt16LE(offset + c * 2));
        assert.ok(Number.isFinite(value) && value >= 0 && value <= 32);
        const expected = Math.round(255 * Math.pow(value / (1 + value), 1 / 2.2));
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
          assert.equal(png.data[((y * 3 + dy) * png.width + (mode * width + x) * 3 + dx) * 4 + c], expected);
        }
      }
    }
    // Far from both the source disc and the mip filter footprint. This does
    // not assert exact near-edge visibility or absence of footprint broadening.
    assert.deepEqual(bytes.subarray((60 * width + 68) * 8, (60 * width + 68) * 8 + 8),
      inputs.subarray((60 * width + 68) * 8, (60 * width + 68) * 8 + 8));
  }
  const faint = readFileSync(new URL('faint-coverage.bin', base));
  for (let i = 0; i < width * height; i++) {
    const a = decodeHalf(0x0010);
    assert.ok(Math.abs(decodeHalf(faint.readUInt16LE(i * 8)) - (.5 * (1 - a) + .03125)) < .0005);
    assert.equal(decodeHalf(faint.readUInt16LE(i * 8 + 6)), .375);
  }
});

test('all-method constant-field receipt preserves HDR, coverage and exact producer packets', async () => {
  const root = new URL('../docs/evidence/dof-gather-20261107/', import.meta.url);
  const receipt = JSON.parse(readFileSync(new URL('report.json', root), 'utf8'));
  const { ray } = await loadRayTransport('glass'), source = ray.createRayDofGatherWGSL();
  assert.equal(readFileSync(new URL('gather.wgsl', root), 'utf8'), source);
  assert.equal(createHash('sha256').update(source).digest('hex'), receipt.sourceSha256);
  assert.equal(receipt.cases.length, 12); assert.deepEqual(receipt.errors, []);
  for (const entry of receipt.cases) {
    const packet = readFileSync(new URL(`${entry.name}-${entry.mode}-frame.bin`, root));
    assert.deepEqual(packet, Buffer.from(packDofGatherFrame({ size: [16, 8], mode: entry.mode, seed: 27 })));
    assert.equal(entry.omittedDispatchPoison, true);
    for (let plane = 0; plane < 2; plane++) {
      const bytes = readFileSync(new URL(`${entry.name}-${entry.mode}-${plane}.bin`, root));
      assert.equal(bytes.length, 2048);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) for (let c = 0; c < 4; c++) {
        assert.ok(Math.abs(decodeHalf(bytes.readUInt16LE(y * 256 + x * 8 + c * 2)) - entry.expected[plane][c]) < .02);
      }
    }
  }
});

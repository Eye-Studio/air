import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { scene } from '../tools/dof-occlusion-reference.mjs';

const root = new URL('../docs/evidence/dof-occlusion-20261107/', import.meta.url);
const bytes = name => readFile(new URL(name, root));
const report = JSON.parse(await bytes('report.json'));
const f32 = data => new Float32Array(data.buffer, data.byteOffset, data.length / 4);
const words = data => new Uint16Array(data.buffer, data.byteOffset, data.length / 2);

test('occlusion receipt authenticates all raw planes, source and exact shared shaders', async () => {
  for (const [name, pin] of Object.entries(report.pins)) {
    const data = await bytes(name);
    assert.equal(data.length, pin.bytes);
    assert.equal(createHash('sha256').update(data).digest('hex'), pin.sha256, name);
  }
  for (const [saved, current] of [['oracle.mjs.txt', '../tools/dof-occlusion-reference.mjs'], ['owner.mjs.txt', '../rhi/webgpu-dof-owner.mjs']])
    assert.equal((await bytes(saved)).toString().replaceAll('\r\n', '\n'),
      (await readFile(new URL(current, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
  const { ray } = await loadRayTransport('glass');
  const factories = { prefilter: ray.createRayDofCoherentPrefilterWGSL, reduce: ray.createRayDofCoherentReduceWGSL,
    gather: ray.createRayDofSplitGatherWGSL, coarseGather: ray.createRayDofSplitCoarseGatherWGSL,
    reconstruct: ray.createRayDofSplitReconstructWGSL, composite: ray.createRayDofCompositeWGSL };
  for (const [name, factory] of Object.entries(factories)) assert.equal((await bytes(name + '.wgsl')).toString(), factory());
  assert.deepEqual(report.scene, scene);
  assert.equal(report.executionPassed, true); assert.equal(report.qualityAccepted, false); assert.deepEqual(report.errors, []);
});

test('finite geometric reference convergence is reproducible from full float planes', async () => {
  const reference = f32(await bytes('reference-f32.bin')), coarse = f32(await bytes('reference-256-f32.bin'));
  assert.equal(reference.length, scene.width * scene.height * 4); assert.equal(reference.length, coarse.length);
  let sum = 0, maximum = 0;
  for (let i = 0; i < reference.length; i++) {
    assert.ok(Number.isFinite(reference[i]) && Number.isFinite(coarse[i]));
    if (i % 4 === 3) { assert.equal(reference[i], 1); assert.equal(coarse[i], 1); continue; }
    const d = Math.abs(reference[i] - coarse[i]); sum += d; maximum = Math.max(maximum, d);
  }
  assert.equal(sum / (scene.width * scene.height * 3), report.convergence.meanAbsolute);
  assert.equal(maximum, report.convergence.maximumAbsolute);
  assert.ok(report.convergence.meanAbsolute < .0025 && maximum < .04);
});

test('actual owner outputs retain alpha, zero-aperture bytes and measured regional error', async () => {
  const sharp = await bytes('sharp.bin'), off = await bytes('off.bin'); assert.deepEqual(sharp, off);
  const reference = f32(await bytes('reference-f32.bin')), objects = new Int8Array(await bytes('objects.bin'));
  assert.equal(new Set(objects).size, scene.spheres.length + 2);
  for (const record of report.records) {
    const output = words(await bytes(record.name + '.bin'));
    for (let i = 0; i < output.length; i++) {
      assert.ok(Number.isFinite(decodeHalf(output[i])));
      if (i % 4 === 3) assert.equal(output[i], 0x3c00);
    }
    for (const region of record.region) {
      let sum = 0, maximum = 0, count = 0;
      for (let p = 0; p < objects.length; p++) if (objects[p] === region.object)
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(decodeHalf(output[p * 4 + c]) - reference[p * 4 + c]);
          sum += d; maximum = Math.max(maximum, d); count++;
        }
      assert.equal(count, region.components); assert.ok(count > 0);
      assert.equal(sum / count, region.meanAbsolute); assert.equal(maximum, region.maximumAbsolute);
    }
  }
});

test('diagnostic display is reconstructed from actual GPU and retained reference, not authored', async () => {
  const image = PNG.sync.read(await bytes('sharp-split-reference.png'));
  assert.equal(image.width, scene.width * 3); assert.equal(image.height, scene.height);
  const planes = [Float32Array.from(words(await bytes('off.bin')), decodeHalf),
    Float32Array.from(words(await bytes('split.bin')), decodeHalf), f32(await bytes('reference-f32.bin'))];
  for (let panel = 0; panel < 3; panel++) for (let y = 0; y < scene.height; y++) for (let x = 0; x < scene.width; x++) {
    const p = (y * scene.width + x) * 4, q = (y * image.width + panel * scene.width + x) * 4;
    for (let c = 0; c < 3; c++) {
      const value = planes[panel][p + c];
      assert.equal(image.data[q + c], Math.round(255 * Math.pow(value / (1 + value), 1 / 2.2)));
    }
    assert.equal(image.data[q + 3], 255);
  }
});

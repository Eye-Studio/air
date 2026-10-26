import test from 'node:test';
import assert from 'node:assert/strict';
import { bmngRowPlan, resampleBmngTile, beginBmngGeneration } from '../tools/cook-bmng-global.mjs';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const W = 86400;
const encode = value => Math.round(255 * (value <= .0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - .055));

test('global row spans are bounded and include the north/south source join', () => {
  for (let row = 0; row < 128; row++) {
    const plan = bmngRowPlan(row);
    assert.ok(plan.last - plan.first <= 340);
    assert.ok(plan.first >= 0 && plan.last <= 43200);
  }
  assert.equal(bmngRowPlan(0).first, 0);
  assert.equal(bmngRowPlan(127).last, 43200);
  assert.ok(bmngRowPlan(64).first < 21600 && bmngRowPlan(64).last > 21600);
  for (const row of [-1, 128, NaN, .5]) assert.throws(() => bmngRowPlan(row), /row/);
});

test('constant sRGB is preserved, output remains opaque, and invalid stripe generations reject', () => {
  const plan = bmngRowPlan(0);
  const stripe = new Uint8Array(W * (plan.last - plan.first) * 3).fill(128);
  const out = resampleBmngTile(stripe, plan.first, 0, 0);
  for (let i = 0; i < out.length; i++) assert.equal(out[i], i % 4 === 3 ? 255 : 128);
  assert.throws(() => resampleBmngTile(stripe, 1, 0, 0), /stripe/);
  assert.throws(() => resampleBmngTile(stripe, 0, 256, 0), /column/);
});

test('date-line and quarter joins sample neighboring source pixels in linear light, not clamped edges', () => {
  const plan = bmngRowPlan(0), stripe = new Uint8Array(W * (plan.last - plan.first) * 3);
  for (let row = 0; row < plan.last - plan.first; row++) {
    stripe[(row * W + W - 1) * 3] = 255;
    stripe[(row * W + 43200 - 1) * 3] = 255;
  }
  const expected = encode(.5 - .5 * plan.scale);
  for (const x of [0, 128]) {
    const out = resampleBmngTile(stripe, plan.first, x, 0);
    assert.ok(Math.abs(out[0] - expected) <= 1);
    assert.notEqual(out[0], 0, 'cross-source contribution must survive');
    assert.equal(out[1], 0); assert.equal(out[2], 0); assert.equal(out[3], 255);
  }
});

test('asymmetric vertical colors interpolate across equator, tile edges and both poles', () => {
  const color = row => [row % 251, (row * 7) % 256, row < 21600 ? 30 : 220];
  const linear = byte => { const s = byte / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; };
  for (const y of [0, 63, 64, 127]) {
    const plan = bmngRowPlan(y), stripe = new Uint8Array(W * (plan.last - plan.first) * 3);
    for (let row = plan.first; row < plan.last; row++) {
      const rgb = color(row), start = (row - plan.first) * W * 3;
      for (let x = 0; x < 340; x++) stripe.set(rgb, start + x * 3);
      stripe.set(rgb, start + (W - 1) * 3);
    }
    const out = resampleBmngTile(stripe, plan.first, 0, y);
    for (const row of [0, 1, 255, 511]) {
      const g = Math.max(0, Math.min(43199, (y * 512 + row + .5) * plan.scale - .5));
      const low = Math.floor(g), weight = g - low, a = color(low), b = color(Math.min(43199, low + 1));
      for (const col of [0, 123, 511]) for (let channel = 0; channel < 3; channel++) {
        const expected = encode(linear(a[channel]) * (1 - weight) + linear(b[channel]) * weight);
        assert.ok(Math.abs(out[(row * 512 + col) * 4 + channel] - expected) <= 1, `y${y}/row${row}/channel${channel}`);
      }
    }
  }
});

test('resume preserves complete root bytes and rejects foreign generations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'air-bmng-resume-'));
  try {
    await beginBmngGeneration(dir, 'a'.repeat(64));
    const file = join(dir, 'manifest.json'), partial = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(partial.status, 'partial');
    const complete = JSON.stringify({ ...partial, status: 'complete', columns: { witness: true } });
    await writeFile(file, complete);
    await beginBmngGeneration(dir, 'a'.repeat(64));
    assert.equal(await readFile(file, 'utf8'), complete);
    await assert.rejects(beginBmngGeneration(dir, 'b'.repeat(64)), /generation mismatch/);
    assert.equal(await readFile(file, 'utf8'), complete);
  } finally { await rm(dir, { recursive: true }); }
});

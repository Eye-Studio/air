import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createOpticalReactiveSupport } from '../shaders/webgpu/optical-reactive-support.mjs';
import { planOpticalReactiveSupport } from '../engine/render/optical-reactive-plan.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const root = new URL('../docs/evidence/optical-reactive-support-receivers-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex'), normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, kind = 'artifacts') {
  const p = index[kind][name]; assert.ok(p, name); const stored = await readFile(new URL(p.file, root));
  assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
  const raw = p.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, p.bytes); assert.equal(sha(raw), p.sha256); return raw;
}
const report = JSON.parse(await load('report.json')), [W, H] = report.size;

test('optical support GPU/native receipts and unchanged shared dilation authenticate', async () => {
  assert.equal(index.mode, 'optical-support');
  for (const kind of ['artifacts', 'nativeArtifacts']) for (const name of Object.keys(index[kind])) await load(name, kind);
  for (const [path, pin] of Object.entries(index.sources)) {
    const raw = await readFile(new URL(pin.file, root)); assert.equal(sha(raw), pin.sha256);
    await assertRequalifiedOpticalSource(path, await readFile(new URL('../' + path, import.meta.url)), raw);
  }
  const native = JSON.parse(await load('manifest.json', 'nativeArtifacts')); assert.equal(native.records.length, 3);
  assert.equal(native.nagaValidated, true); assert.equal(native.runtimeActivated, false); assert.equal(native.gpuExecuted, false);
  for (const r of native.records) { assert.equal(r.validation.exitCode, 0); assert.equal(sha(await load(r.file, 'nativeArtifacts')), r.sha256); }
  const h = await loadRayTransport('glass'), graph = createOpticalReactiveSupport({ h });
  assert.equal(graph.horizontal, h.ray.createRayDofReactiveDilateWGSL('horizontal'));
  for (const id of ['seed', 'horizontal', 'vertical']) {
    assert.equal(normalize(graph[id]), normalize(await load(`${id}.wgsl`)));
    assert.equal(normalize(graph[id]), normalize(await load(`lab/${id}.wgsl`, 'nativeArtifacts')));
  }
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
});

test('all twelve actual masks equal complete independent dilation/tile references', async () => {
  assert.deepEqual(report.records.map(r => r.id), ['static', 'dynamic', 'wide-penumbra', 'reflection', 'nonplanar', 'camera-motion', 'camera-reflection', 'invalid-normal', 'disocclusion', 'normal-disocclusion', 'history-missing', 'indirect-full']);
  for (const r of report.records) {
    const actual = await load(`${r.id}-mask.bin`), expected = await load(`${r.id}-reference.bin`); let count = 0;
    for (let i = 0; i < W * H; i++) { assert.ok(expected[i] === 0 || expected[i] === 1); assert.equal(actual.readUInt32LE(i * 4), expected[i] ? 255 : 0); count += expected[i]; }
    assert.equal(count, r.count);
  }
  assert.equal(report.records.find(r => r.id === 'static').count, 0);
  assert.equal(report.records.find(r => r.id === 'camera-motion').count, 44 * H);
  assert.equal(report.records.find(r => r.id === 'camera-reflection').count, 900);
  for (const id of ['history-missing', 'indirect-full']) assert.equal(report.records.find(r => r.id === id).count, W * H);
  const options = JSON.parse(await load('planner-options.json')), plan = planOpticalReactiveSupport(options);
  assert.deepEqual(Buffer.from(plan.frameBytes), await load('dynamic-frame.bin'));
  assert.deepEqual(Buffer.from(plan.tileBytes.buffer), await load('dynamic-tiles.bin'));
});

test('real FBX vertices and independent area-shadow/aperture projections remain inside actual GPU support', async () => {
  const masks = [await load('dynamic-mask.bin'), await load('wide-penumbra-mask.bin')], rows = JSON.parse(await load('surface-shadow-witnesses.json'));
  assert.equal(rows.length, report.witnesses); assert.equal(rows.filter(r => r[2]).length, report.shadowWitnesses);
  for (const [x, y, kind, light] of rows) { assert.ok(x >= 0 && x < W && y >= 0 && y < H && (kind === 0 || kind === 1) && (light === 0 || light === 1)); assert.equal(masks[light][(y * W + x) * 4], 255); }
  const ib = await load('input-indices.bin'), indices = Uint32Array.from({ length: ib.length / 4 }, (_, i) => ib.readUInt32LE(i * 4)); assert.equal(indices.length / 3, 94800);
  const options = JSON.parse(await load('planner-options.json')), c = options.camera, focal = H / Math.tan(c.fov * Math.PI / 360);
  let verified = 0;
  for (const name of ['input-current-positions.bin', 'input-previous-positions.bin']) {
    const positions = await load(name);
    for (let s = 0; s < 64; s++) {
      const tri = s * 1391 % (indices.length / 3), p = [0, 1, 2].map(k => [0, 1, 2].reduce((sum, j) => sum + [.25, .5, .25][j] * positions.readFloatLE((indices[tri * 3 + j] * 3 + k) * 4), 0));
      for (const [lightIndex, height] of [6, 2].entries()) {
        if (p[1] < -.55 || p[1] >= height) continue;
        const light = [-1.5 + 3 * (s / 63), height + .05, 1.1], t = (height + .6) / (height + .05 - p[1]);
        const q = light.map((v, k) => v + t * (p[k] - v));
        for (const point of [p, q]) for (let j = 0; j < 4; j++) {
          const a = j * Math.PI / 2, lens = [Math.cos(a) * c.apertureDiameter / 2, Math.sin(a) * c.apertureDiameter / 2, 0];
          const v = point.map((x, k) => x - lens[k]), length = Math.hypot(...v), direction = v.map(x => x / length), b = lens.reduce((sum, x, k) => sum + x * direction[k], 0);
          const distance = -b + Math.sqrt(b * b + c.focusDistance ** 2 - lens[0] ** 2 - lens[1] ** 2);
          const focus = lens.map((x, k) => x + distance * direction[k]); if (focus[2] <= 0) continue;
          const x = Math.floor(W / 2 + focal * focus[0] / focus[2]), y = Math.floor(H / 2 - focal * focus[1] / focus[2]);
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          assert.equal(masks[lightIndex][(y * W + x) * 4], 255); verified++;
        }
      }
    }
  }
  assert.ok(verified > 1000);
});

test('actual support clears current and vacated synthetic history while safe pixels accumulate', async () => {
  const mask = await load('dynamic-mask.bin'), history = await Promise.all([0, 1, 2].map(i => load(`history-${i}.bin`)));
  let rejected = 0, safe = 0;
  for (let p = 0; p < W * H; p++) {
    assert.equal(history[0].readFloatLE(p * 16), 1); assert.equal(history[0].readFloatLE(p * 16 + 12), 1);
    if (mask[p * 4]) {
      for (const image of history.slice(1)) for (const [c, value] of [.125, .25, .5, 1].entries()) assert.equal(image.readFloatLE(p * 16 + c * 4), value);
      rejected++;
    } else {
      for (const [c, value] of [.5625, .125, .25, 2].entries()) assert.equal(history[1].readFloatLE(p * 16 + c * 4), value);
      for (const [c, value] of [1.25 / 3, .5 / 3, 1 / 3, 3].entries()) assert.ok(Math.abs(history[2].readFloatLE(p * 16 + c * 4) - value) < 1e-7);
      safe++;
    }
  }
  assert.equal(rejected, report.rejected); assert.equal(safe, report.accumulated); assert.ok(safe > W * H / 2);
});

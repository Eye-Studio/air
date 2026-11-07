import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { imageError } from '../tools/aperture-frame-reference.mjs';

const root = new URL('../docs/evidence/aperture-pixel-20261107/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
async function artifact(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root));
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const report = JSON.parse(await artifact('report.json')), [W, H] = report.size;
const values = bytes => Float64Array.from({ length: W * H * 4 }, (_, i) => bytes.readDoubleLE(i * 8));

test('pixel estimator receipt preserves raw/stored pins and current source semantics across checkout line endings', async () => {
  assert.equal(index.mode, 'pixel'); assert.equal(Object.keys(index.artifacts).length, 41);
  assert.equal(Object.keys(index.sources).length, 11);
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await artifact(name); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
  }
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + path, import.meta.url));
    assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    assert.equal(saved.toString().replaceAll('\r\n', '\n'), current.toString().replaceAll('\r\n', '\n'), path);
  }
});

test('independent per-pixel CPU rays and F64 averages reproduce strict radiance parity and retained noisy results', async () => {
  const reference = values(await artifact('input-reference256-mean-f64.bin'));
  for (const count of [4, 16]) {
    const pitch = Math.ceil(W * 8 / 256) * 256, stride = pitch * H;
    const cpuRaw = await artifact(`cpu${count}-raw.bin`), pixelRaw = await artifact(`pixel${count}-raw.bin`);
    const cpu = values(await artifact(`cpu${count}-mean-f64.bin`)), pixel = values(await artifact(`pixel${count}-mean-f64.bin`));
    assert.equal(cpuRaw.length, stride * count); assert.equal(pixelRaw.length, stride);
    const expected = new Float64Array(W * H * 4);
    for (let s = 0; s < count; s++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) {
      const p = (y * W + x) * 4 + c, v = decodeHalf(cpuRaw.readUInt16LE(s * stride + y * pitch + x * 8 + c * 2));
      assert.ok(Number.isFinite(v)); if (c === 3) assert.equal(v, 1);
      expected[p] += v / count;
      if (s === 0) assert.equal(pixel[p], decodeHalf(pixelRaw.readUInt16LE(y * pitch + x * 8 + c * 2)));
    }
    assert.deepEqual(cpu, expected);
    const parity = imageError(pixel, cpu); assert.deepEqual(parity, report.parity.find(p => p.count === count).error);
    assert.ok(parity.maximum <= .004);
    assert.deepEqual(imageError(pixel, reference), report.results.find(p => p.name === `pixel${count}`).errorToFinite256);
    assert.deepEqual(imageError(cpu, reference), report.results.find(p => p.name === `cpu${count}`).errorToFinite256);
  }
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
});

test('CPU reference ray storage reads follow pixel rejection, including the odd-view sentinel path', async () => {
  for (const name of Object.keys(report.pins).filter(n => n.startsWith('reference-') && n.endsWith('.wgsl'))) {
    const source = (await artifact(name)).toString(), entry = source.slice(source.indexOf(name === 'reference-visibility.wgsl' ? 'fn traceMain' : 'fn directMain'));
    assert.ok(entry.indexOf('u32(pixel.x) >= dims.x') >= 0);
    assert.ok(entry.indexOf('u32(pixel.x) >= dims.x') < entry.indexOf('qaPixelOrigin = qaFrameRays'));
    assert.ok(entry.indexOf('qaPixelOrigin = qaFrameRays') < entry.indexOf('let camPos = uCamPos()'));
  }
});

test('noisy previews are exact fixed transforms of the captured radiance, not separately generated images', async () => {
  for (const count of [4, 16]) {
    const hdr = values(await artifact(`pixel${count}-mean-f64.bin`)), png = PNG.sync.read(await artifact(`pixel${count}.png`));
    assert.equal(png.width, W); assert.equal(png.height, H);
    for (let p = 0; p < W * H; p++) for (let c = 0; c < 3; c++) {
      const v = Math.max(0, hdr[p * 4 + c]), mapped = v / (1 + v);
      const expected = Math.round(255 * (mapped <= .0031308 ? 12.92 * mapped : 1.055 * mapped ** (1 / 2.4) - .055));
      assert.equal(png.data[p * 4 + c], expected);
    }
  }
});

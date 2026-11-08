// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createTiledAperturePrimary } from '../shaders/webgpu/aperture-primary-tile.mjs';
import { createApertureVisibilityCoverageWGSL } from '../shaders/webgpu/aperture-visibility-coverage.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';

const W = 512, H = 320, N = W * H, SAMPLES = 64, PROBES = N / 64;
const reader = createOpticalEvidenceReader(new URL('../docs/evidence/aperture-visibility-coverage-20261108/', import.meta.url));
const load = async name => (await reader).readArtifact(name);
const report = load('report.json').then(b => JSON.parse(b));
const text = b => b.toString().replaceAll('\r\n', '\n');
const character = word => (Math.floor(decodeHalf(word) + .01) & 2) !== 0;

test('entry-v0 historical: all stored/raw hashes and source text authenticate; coverage-only scope and cleanup remain explicit', async () => {
  const a = await reader, r = await report;
  for (const name of Object.keys(a.index.artifacts)) await load(name);
  for (const [name, pin] of Object.entries(r.pins)) {
    const indexed = a.index.artifacts[name]; assert.ok(indexed, name);
    for (const field of ['bytes', 'sha256', 'storedBytes', 'storedSha256']) assert.equal(indexed[field], pin[field]);
  }
  for (const path of Object.keys(a.index.sources ?? {}))
    assert.equal(text(await a.readSource(path)), text(await readFile(new URL('../' + path, import.meta.url))), path);
  for (const name of Object.keys(r.pins).filter(n => n.startsWith('source-'))) {
    const path = name.slice(7, -4).replaceAll('__', '/');
    assert.equal(text(await load(name)), text(await readFile(new URL('../' + path, import.meta.url))), path);
  }
  assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
  assert.equal(r.width, W); assert.equal(r.height, H); assert.equal(r.samples, SAMPLES);
  assert.equal(r.frame, 64); assert.equal(r.cameraCase, 'downward-shadow-witness');
  assert.match(r.retainedGeometry, /Full primary depths validated live, not fully archived/);
  for (const flag of ['qualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) assert.equal(r[flag], false);
  assert.match(r.scope, /not a finished DOF color compositor/);
  assert.equal(r.hostAfter.resources, 0); assert.equal(r.hostAfter.transport.recordBytes, 0);
  assert.equal(r.hostAfter.inputs.bytes, 0); assert.equal(r.hostAfter.pose.bytes, 0);
});

test('entry-v0 historical: all flags rederive exact 64-sample counts conditional on live depth validity; independent grid probes are valid', async () => {
  const r = await report; assert.equal(r.invalidSamples, 0);
  // Full positive finite depths were checked live. They are NOT retained for
  // every pixel; this count reconstruction explicitly conditions on that fact.
  // This is opaque dry-Lab coverage only: canonical sky misses (t <= 0) are
  // currently classified invalid, not represented as valid environment samples.
  const counts = new Uint32Array(N * 4);
  for (let sample = 0; sample < SAMPLES; sample++) {
    const flags = await load(`sample${sample}-flags.bin`), probes = await load(`sample${sample}-probes.bin`);
    assert.equal(flags.length, N * 2); assert.equal(probes.length, PROBES * 10);
    for (let p = 0; p < N; p++) {
      const word = flags.readUInt16LE(p * 2), value = decodeHalf(word);
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 65504);
      counts[p * 4 + (character(word) ? 0 : 1)]++; counts[p * 4 + 3]++;
    }
    for (let i = 0; i < PROBES; i++) {
      const x = 4 + (i % (W / 8)) * 8, y = 4 + Math.floor(i / (W / 8)) * 8, at = i * 10;
      assert.equal(probes.readUInt16LE(at), flags.readUInt16LE((y * W + x) * 2));
      const depth = probes.readFloatLE(at + 2), lx = decodeHalf(probes.readUInt16LE(at + 6)), ly = decodeHalf(probes.readUInt16LE(at + 8));
      assert.ok(Number.isFinite(depth) && depth > 0);
      assert.ok(Number.isFinite(lx) && Number.isFinite(ly) && lx * lx + ly * ly <= 1.000001);
    }
  }
  const actual = await load('counts.bin'); assert.equal(actual.length, N * 16);
  const png = PNG.sync.read(await load('coverage.png')); assert.equal(png.width, W); assert.equal(png.height, H);
  let mixed = 0, totalCharacter = 0, invalid = 0;
  for (let p = 0; p < N; p++) {
    for (let c = 0; c < 4; c++) assert.equal(actual.readFloatLE((p * 4 + c) * 4), counts[p * 4 + c]);
    assert.equal(counts[p * 4] + counts[p * 4 + 1] + counts[p * 4 + 2], SAMPLES);
    mixed += counts[p * 4] > 0 && counts[p * 4] < SAMPLES;
    totalCharacter += counts[p * 4]; invalid += counts[p * 4 + 2];
    const shade = Math.round(counts[p * 4] * 255 / SAMPLES);
    for (let c = 0; c < 3; c++) assert.equal(png.data[p * 4 + c], shade);
    assert.equal(png.data[p * 4 + 3], 255);
  }
  assert.equal(mixed, r.mixedPixels); assert.ok(mixed > 0);
  assert.equal(totalCharacter, r.characterSamples); assert.equal(invalid, r.invalidSamples);
});

test('entry-v0 historical: saturated history rejects with -1 and central reset classifies independently of rejected history', async () => {
  const rejected = await load('overflow-control.bin'), counts = await load('center-counts.bin'), material = await load('center-material.bin');
  assert.equal(rejected.length, N * 16); assert.equal(counts.length, N * 16); assert.equal(material.length, N * 8);
  for (let p = 0; p < N; p++) {
    for (let c = 0; c < 4; c++) assert.equal(rejected.readFloatLE(p * 16 + c * 4), -1);
    const isCharacter = character(material.readUInt16LE(p * 8 + 4));
    assert.equal(counts.readFloatLE(p * 16), isCharacter ? 1 : 0);
    assert.equal(counts.readFloatLE(p * 16 + 4), isCharacter ? 0 : 1);
    assert.equal(counts.readFloatLE(p * 16 + 8), 0); assert.equal(counts.readFloatLE(p * 16 + 12), 1);
  }
  // Invalid current-depth/flags and fractional/NaN history cases are CPU-tested,
  // not injected controls in this retained GPU execution.
});

test('entry-v0 historical: all 64 primary-plus-reducer timestamp intervals reproduce the reported range, not a frame budget', async () => {
  const r = await report, times = await load('times.bin'); assert.equal(times.length, SAMPLES * 16);
  const ms = []; let previousEnd = 0n;
  for (let i = 0; i < SAMPLES; i++) {
    const start = times.readBigUInt64LE(i * 16), end = times.readBigUInt64LE(i * 16 + 8);
    assert.ok(start >= previousEnd && end > start && end - start < 120000000000n);
    ms.push(Number(end - start) / 1e6); previousEnd = end;
  }
  assert.deepEqual([Math.min(...ms), Math.max(...ms)], r.millisecondsRange);
  assert.equal(r.performanceAccepted, false);
});

test('entry-v0 historical: executed sampled/central/reducer WGSL matches current factories and the pitched authenticated frame', async () => {
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false, cloudTransport: false, lineLighting: true };
  const sampled = createTiledAperturePrimary({ h, params });
  const quantizer = h.builder.functionRange(sampled, 'apertureQuantizedStateLens').text;
  const center = sampled.replace(quantizer, 'fn apertureQuantizedStateLens(lens: vec2f) -> vec2f { return vec2f(0.0); }');
  assert.equal((await load('sampled.wgsl')).toString(), sampled);
  assert.equal((await load('center.wgsl')).toString(), center);
  assert.equal((await load('coverage.wgsl')).toString(), createApertureVisibilityCoverageWGSL());
  const fixture = await loadOpticalLabMotionFrames(), frame = fixture.frames[63], uniform = Buffer.from(frame.uniform);
  const pitch = 20 * Math.PI / 180;
  for (const [word, values] of [[72, [0, -Math.sin(pitch), Math.cos(pitch)]], [80, [0, Math.cos(pitch), Math.sin(pitch)]]])
    values.forEach((v, i) => uniform.writeFloatLE(v, (word + i) * 4));
  assert.deepEqual(await load('uniform.bin'), uniform);
});

test('entry-v0 historical: authenticated sibling parity and grid transitions expose nearer/farther replacements without identifying occluders', async () => {
  const sibling = await createOpticalEvidenceReader(new URL('../docs/evidence/dof-hidden-character-20261108/', import.meta.url));
  const centerMaterial = await load('center-material.bin'), depth = await sibling.readArtifact('frame64-main-depth.bin');
  assert.deepEqual(centerMaterial, await sibling.readArtifact('frame64-main-material.bin'));
  assert.deepEqual(await load('uniform.bin'), await sibling.readArtifact('frame64-uniform.bin'));
  assert.equal(depth.length, N * 16);
  let nearer = 0, farther = 0, halo = 0;
  for (let sample = 0; sample < SAMPLES; sample++) {
    const probes = await load(`sample${sample}-probes.bin`); assert.equal(probes.length, PROBES * 10);
    for (let i = 0; i < PROBES; i++) {
      const x = 4 + i % (W / 8) * 8, y = 4 + Math.floor(i / (W / 8)) * 8, p = y * W + x;
      const centerCharacter = character(centerMaterial.readUInt16LE(p * 8 + 4));
      const sampleCharacter = character(probes.readUInt16LE(i * 10));
      const oldDepth = depth.readFloatLE(p * 16 + 12), sampleDepth = probes.readFloatLE(i * 10 + 2);
      assert.ok(Number.isFinite(oldDepth) && oldDepth > 0 && Number.isFinite(sampleDepth) && sampleDepth > 0);
      if (centerCharacter && !sampleCharacter) {
        if (sampleDepth < oldDepth - .01) nearer++;
        if (sampleDepth > oldDepth + .01) farther++;
      }
      if (!centerCharacter && sampleCharacter) halo++;
    }
  }
  assert.deepEqual({ nearer, farther, halo }, { nearer: 22, farther: 1104, halo: 1016 });
  // These are lens-sample/grid observations, not unique-pixel counts or a
  // depth-only identity proof. They do not admit naive character-over-BG.
});

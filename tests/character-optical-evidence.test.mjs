// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { opticalFrameScene as scene } from '../tools/aperture-frame-reference.mjs';
import { bruteCharacterRay } from '../tools/helpers/character-visibility-reference.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { assertBoxSourceRevision } from './helpers/box-source-revision.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createPixelApertureVisibility } from '../shaders/webgpu/aperture-pixel-transport.mjs';

const root = new URL('../docs/evidence/character-optical-primary-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
async function load(name, native = false) {
  const pin = (native ? index.nativeArtifacts : index.artifacts)[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const report = JSON.parse(await load('report.json'));
const array = (raw, Type) => new Type(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));

test('entry-v0 historical: actual asset, archived GPU artifacts, current sources and six Naga exports authenticate', async () => {
  assert.equal(index.mode, 'character'); assert.equal(Object.keys(index.artifacts).length, 44);
  assert.equal(Object.keys(index.nativeArtifacts).length, 7); assert.equal(Object.keys(index.sources).length, 18);
  const asset = await readFile(new URL('../' + report.sourceAsset.path, import.meta.url));
  assert.equal(asset.length, report.sourceAsset.bytes); assert.equal(sha(asset), report.sourceAsset.sha256);
  for (const [name, pin] of Object.entries(report.pins)) { const raw = await load(name); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); }
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + path, import.meta.url));
    assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    if (path === 'shaders/webgpu/ray-scene.js') assertBoxSourceRevision(normalize(saved), normalize(current));
    else assert.equal(normalize(current), normalize(saved), path);
  }
  const native = JSON.parse(await load('manifest.json', true)); assert.equal(native.records.length, 6);
  assert.equal(native.nagaValidated, true); assert.equal(native.runtimeActivated, false); assert.equal(native.gpuExecuted, false);
  for (const pin of native.records) {
    const raw = await load(pin.file, true); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
    assert.equal(pin.validation.exitCode, 0); assert.match(pin.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('entry-v0 historical: current full-BVH optical module and character helpers match actual GPU source', async () => {
  const base = withCharacterBvhVisibility(await loadRayTransport('glass')), h = withApertureLensState(base);
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false, cloudTransport: false, primarySkyDeferred: false };
  assert.equal(normalize(createPixelApertureVisibility({ h, params })), normalize(await load('optical-actual.wgsl')));
  const source = normalize(await load('character-visibility.wgsl')), range = h.builder.functionRange;
  const character = base.ray.createRayCharacterWGSL();
  for (const name of ['traceCharacter', 'qaCharacterNearest', 'applyCharacterNormal', 'qaCharacterTriUv', 'intersectTriangle'])
    assert.equal(range(source, name).text, range(character, name).text);
});

test('entry-v0 historical: both full animated poses independently reproduce brute indexed CPU distances, UVs and silhouettes', async () => {
  const rays = array(await load('rays.bin'), Float32Array), indices = array(await load('indices.bin'), Uint32Array), uvs = array(await load('uv.bin'), Float32Array);
  assert.equal(indices.length / 3, 94800); assert.equal(rays.length / 8, 256);
  assert.notDeepEqual(await load('pose0-packet.bin'), await load('pose1-packet.bin'));
  for (const [i, receipt] of report.poses.entries()) {
    const positions = array(await load(`pose${i}-positions.bin`), Float32Array), expected = array(await load(`pose${i}-expected-f64.bin`), Float64Array);
    const actual = await load(`pose${i}-actual.bin`); assert.equal(positions.length / 3, 65691);
    let hits = 0, maximumDistanceError = 0, maximumUvError = 0;
    for (let r = 0; r < 256; r++) {
      const hit = bruteCharacterRay({ positions, indices, uvs }, rays.subarray(r * 8, r * 8 + 3), rays.subarray(r * 8 + 4, r * 8 + 7));
      assert.deepEqual([hit.distance, ...hit.uv, hit.triangle], [...expected.subarray(r * 4, r * 4 + 4)]);
      const t = actual.readFloatLE(r * 48); assert.equal(t > 0, hit.distance > 0);
      if (t <= 0) continue; hits++; assert.equal(actual.readFloatLE(r * 48 + 12), 1);
      maximumDistanceError = Math.max(maximumDistanceError, Math.abs(t - hit.distance));
      for (let c = 0; c < 2; c++) maximumUvError = Math.max(maximumUvError, Math.abs(actual.readFloatLE(r * 48 + 4 + c * 4) - hit.uv[c]));
      for (let c = 0; c < 12; c++) assert.ok(Number.isFinite(actual.readFloatLE(r * 48 + c * 4)));
    }
    assert.equal(hits, receipt.hits); assert.equal(256 - hits, receipt.misses);
    assert.equal(maximumDistanceError, receipt.maximumDistanceError); assert.equal(maximumUvError, receipt.maximumUvError);
    assert.ok(hits > 20 && maximumDistanceError <= .0001 && maximumUvError <= .001);
    for (const suffix of ['absent', 'invalid-range', 'fractional']) {
      const raw = await load(`pose${i}-${suffix}.bin`); for (let r = 0; r < 256; r++) assert.ok(raw.readFloatLE(r * 48) < 0);
    }
  }
});

test('entry-v0 historical: exact coplanar UV ties retain lowest original triangle ID despite reversed leaf order', async () => {
  const packet = array(await load('tie-packet.bin'), Float32Array), actual = await load('tie-actual.bin');
  assert.equal(packet[15], 1); assert.equal(packet[23], 0);
  let hits = 0; for (let r = 0; r < 256; r++) if (actual.readFloatLE(r * 48) > 0) {
    hits++; assert.ok(Math.abs(actual.readFloatLE(r * 48 + 4) - .1) < .00001); assert.ok(Math.abs(actual.readFloatLE(r * 48 + 8) - .2) < .00001);
  }
  assert.equal(hits, report.equalDistanceTie.hits); assert.ok(hits > 0);
  assert.equal(report.equalDistanceTie.preferredTriangle, 0); assert.equal(report.equalDistanceTie.reversedLeafOrder, true);
});

test('entry-v0 historical: actual full-mesh optical primary matches supplied CPU rays, rejects pinhole silhouette and preserves all material fields', async () => {
  const actual = await Promise.all([0, 1, 2, 3].map(i => load(`optical-actual-hit${i}.bin`)));
  const reference = await Promise.all([0, 1, 2, 3].map(i => load(`optical-reference-hit${i}.bin`)));
  const wrong = await load('optical-wrong-hit2.bin'), rays = await load('optical-reference-rays.bin');
  const [W, H] = report.opticalPrimary.size;
  let characterPixels = 0, wrongSilhouettePixels = 0, maximumDistanceError = 0, maximumMaterialError = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, flag = b => (Math.round(decodeHalf(b.readUInt16LE(p * 8 + 4))) & 2) !== 0;
    assert.equal(flag(actual[2]), flag(reference[2])); if (flag(actual[2])) characterPixels++;
    if (flag(actual[2]) !== flag(wrong)) wrongSilhouettePixels++;
    const lens = [4, 6].map(c => decodeHalf(actual[3].readUInt16LE(p * 8 + c)));
    const ray = cameraRay(x, y, lens, scene);
    [...ray.origin, 0, ...ray.direction, 0].forEach((v, c) => assert.equal(rays.readFloatLE((p * 8 + c) * 4), Math.fround(v)));
    assert.notEqual(actual[0].readFloatLE(p * 16 + 12), 0);
    maximumDistanceError = Math.max(maximumDistanceError, Math.abs(actual[0].readFloatLE(p * 16 + 12) - reference[0].readFloatLE(p * 16 + 12)));
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(actual[0].readFloatLE(p * 16 + c * 4) - reference[0].readFloatLE(p * 16 + c * 4)) <= .004);
    for (const i of [1, 2, 3]) for (let c = 0; c < (i === 3 ? 2 : 4); c++) maximumMaterialError = Math.max(maximumMaterialError,
      Math.abs(decodeHalf(actual[i].readUInt16LE(p * 8 + c * 2)) - decodeHalf(reference[i].readUInt16LE(p * 8 + c * 2))));
  }
  assert.equal(characterPixels, report.opticalPrimary.characterPixels); assert.equal(wrongSilhouettePixels, report.opticalPrimary.wrongSilhouettePixels);
  assert.equal(maximumDistanceError, report.opticalPrimary.maximumDistanceError); assert.equal(maximumMaterialError, report.opticalPrimary.maximumMaterialError);
  assert.ok(characterPixels > 100 && wrongSilhouettePixels > 100 && maximumDistanceError <= .0001 && maximumMaterialError <= .004);
  assert.equal(report.opticalPrimary.lateRaster, false); assert.equal(report.opticalPrimary.raySubsetTriangles, 0);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
  assert.deepEqual(report.errors, []);
});

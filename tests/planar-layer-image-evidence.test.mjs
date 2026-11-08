import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createSpecularPlanarSources } from '../shaders/webgpu/specular-planar-sources.mjs';
import { createGlossyOpticalEligibility } from '../shaders/webgpu/glossy-optical-eligibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { createAdditiveDofCompositeWGSL } from '../shaders/webgpu/dof-additive-composite.mjs';
import { createOpticalHybridCompositeWGSL } from '../shaders/webgpu/optical-hybrid-composite.mjs';
import { packPlanarOpticalFaces } from '../engine/render/planar-optical-faces.mjs';
import { planOpticalGeometryDemand, planOpticalGeometryTransition } from '../engine/render/optical-geometry-demand.mjs';
import { restoreDefaultOrbitalSceneWrapper, restoreDefaultOrbitalManifestWiring } from './helpers/box-source-revision.mjs';

const W = 512, H = 320, N = W * H;
const sha = b => createHash('sha256').update(b).digest('hex');
const text = b => b.toString().replaceAll('\r\n', '\n');
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const f = (b, p, c) => b.readFloatLE(p * 16 + c * 4);
const half = (b, p, c) => decodeHalf(b.readUInt16LE(p * 8 + c * 2));
const close = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}; bound ${e}`);
const scene = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: true };
const compactFactory = createSpecularPlanarSources({ h, params });
const glossyFactory = createGlossyOpticalEligibility({ h, params });
const transportGraph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });

function weightAt(weights, p) {
  const x = (p % W + .5) / 8 - .5, y = (Math.floor(p / W) + .5) / 8 - .5;
  const bx = Math.floor(x), by = Math.floor(y), fx = x - bx, fy = y - by;
  let weight = 0;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++)
    weight += weights[Math.max(0, Math.min(H / 8 - 1, by + j)) * (W / 8) + Math.max(0, Math.min(W / 8 - 1, bx + i))]
      * (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
  return weight;
}
// Bound the actual F32 -> texture F16 conversion by its two adjacent finite
// halves, including F32 accumulation before the texture write. The CPU double
// expression is not a bit-exact shader reference. Alpha/copy checks stay exact.
function halfConversion(actual, value) {
  assert.ok(Number.isFinite(value) && value >= 0 && value <= 65504);
  let lo = 0, hi = 0x7bff;
  while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (decodeHalf(mid) < value) lo = mid + 1; else hi = mid; }
  assert.ok(actual === lo || (lo > 0 && value < decodeHalf(lo) && actual === lo - 1),
    `half ${actual} does not bracket ${value}`);
}

for (const label of ['authored', 'downward']) {
  const archive = await createOpticalEvidenceReader(new URL(`../docs/evidence/planar-layer-images-qualified-20261108/${label}/`, import.meta.url));
  const load = name => archive.readArtifact(name), report = JSON.parse(await load('report.json'));
  const selection = JSON.parse(await load('selection.json'));
  const core = planOpticalGeometryDemand({ camera: selection.camera, bounds: selection.bounds });
  const transition = planOpticalGeometryTransition({ plan: core, transitionPixels: 16 });
  const selected = p => transition.words[Math.floor(Math.floor(p / W) / 8) * (W / 8) + Math.floor((p % W) / 8)] === 1;

  test(`${label}: all 73 historical artifacts and default-source revisions authenticate independently of repacked gzip storage`, async () => {
    assert.equal(Object.keys(archive.index.artifacts).length, 73);
    for (const name of Object.keys(archive.index.artifacts)) await load(name);
    for (const [name, pin] of Object.entries(report.pins)) {
      const raw = await load(name); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
      // Report stored pins describe the original capture, NOT the repacked
      // archive blobs. The reader separately authenticates archive storage.
      if (name.startsWith('source-')) {
        const path = name.slice(7, -4).replaceAll('__', '/');
        let current=text(await readFile(new URL('../' + path, import.meta.url)));
        // Authenticated archived execution stays on the old default JS wrapper.
        if(path==='shaders/webgpu/ray-scene.js')current=restoreDefaultOrbitalSceneWrapper(current);
        if(path==='shaders/webgpu/ray-pass-manifest.js')current=restoreDefaultOrbitalManifestWiring(current);
        if(path==='shaders/webgpu/specular-planar-sources.mjs'){
          // Exact reviewed host extension, not new GPU evidence: default WGSL
          // and manifest remain compared byte/deep-exact below. The new guide
          // option has its own current GPU receipt. Unknown source drift fails.
          assert.equal(sha(text(raw)),'67beedee106bc8e1d1072016186d44431cd02e7bebfdc03bb845a1352200b6b7');
          assert.equal(sha(current),'bf56980ff8e48d4fecfb691d4a7695d9f741582393b68d333c15554c91956814');
        }else assert.equal(text(raw),current,path);
      }
    }
    assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
    assert.equal(report.cameraCase, label); assert.equal(report.width, W); assert.equal(report.height, H); assert.equal(report.samples, 64);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
    assert.match(report.scope, /not complete occlusion/);
    assert.equal(report.hostAfter.resources, 0); assert.equal(report.hostAfter.inputs.bytes, 0);
    assert.equal(report.hostAfter.transport.recordBytes, 0); assert.equal(report.transportAfter.recordBytes, 0);
    for (const owner of report.dofAfter) assert.equal(owner.retainedBytes, 0);
    assert.equal((await load('compact.wgsl')).toString(), compactFactory.code);
    assert.deepEqual(JSON.parse(await load('compact-manifest.json')), compactFactory.manifest);
    assert.equal((await load('glossy-eligibility.wgsl')).toString(), glossyFactory.code);
    assert.deepEqual(JSON.parse(await load('glossy-manifest.json')), glossyFactory.manifest);
    assert.equal((await load('additive-composite.wgsl')).toString(), createAdditiveDofCompositeWGSL({ h }));
    assert.equal((await load('hybrid.wgsl')).toString(), createOpticalHybridCompositeWGSL());
    const transport = { 'transport-primary.wgsl': transportGraph.primary, 'transport-center.wgsl': transportGraph.centerPrimary };
    for (const role of transportGraph.roles) for (const [name, code] of Object.entries(role.graph.files))
      transport[`transport-${role.id}-${name}.wgsl`] = code;
    assert.equal(Object.keys(transport).length, 17);
    assert.deepEqual(Object.keys(report.pins).filter(n => n.startsWith('transport-')).sort(), Object.keys(transport).sort());
    for (const [name, code] of Object.entries(transport)) assert.equal((await load(name)).toString(), code, name);
    const factories = { prefilter: h.ray.createRayDofCoherentPrefilterWGSL, reduce: h.ray.createRayDofCoherentReduceWGSL,
      gather: h.ray.createRayDofSplitGatherWGSL, coarseGather: h.ray.createRayDofSplitCoarseGatherWGSL,
      reconstruct: h.ray.createRayDofSplitReconstructWGSL, composite: h.ray.createRayDofCompositeWGSL };
    assert.deepEqual(Object.keys(report.pins).filter(n => n.startsWith('dof-')).sort(), Object.keys(factories).map(n => `dof-${n}.wgsl`).sort());
    for (const [name, factory] of Object.entries(factories)) assert.equal((await load(`dof-${name}.wgsl`)).toString(), factory(), name);
  });

  test(`${label}: actual authored face packet and camera/listed geometry reconstruct physical core/transition`, async () => {
    const uniform = await load('uniform.bin'), boxes = await scene.readArtifact('executed-binding6.bin'), faces = [];
    for (let b = 0; b < uniform.readFloatLE(31 * 4); b++) {
      const v = offset => [0, 1, 2].map(c => boxes.readFloatLE(b * 96 + offset + c * 4));
      const center = v(0), axes = [16, 32, 48].map(o => { const a = v(o); return a.map(x => x / Math.hypot(...a)); });
      const extents = [12, 28, 44].map(o => boxes.readFloatLE(b * 96 + o));
      for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
        const normal = axes[axis].map(x => x * sign), other = [0, 1, 2].filter(i => i !== axis);
        faces.push({ center: center.map((x, c) => x + normal[c] * extents[axis]), normal,
          tangentX: axes[other[0]], tangentY: axes[other[1]], halfExtent: other.map(i => extents[i]),
          normalBias: .01, positionTolerance: .001 });
      }
    }
    assert.equal(faces.length, 48);
    assert.equal(JSON.stringify(faces), JSON.stringify(JSON.parse(await load('faces.json'))));
    assert.deepEqual(bytes(packPlanarOpticalFaces(faces)), await load('faces.bin'));
    for (const [key, word] of [['position', 4], ['forward', 72], ['right', 76], ['up', 80]])
      assert.deepEqual(selection.camera[key], [0, 1, 2].map(c => uniform.readFloatLE((word + c) * 4)));
    for (const [key, word] of [['fov', 7], ['apertureDiameter', 10], ['focusDistance', 11]])
      assert.equal(selection.camera[key], uniform.readFloatLE(word * 4));
    assert.equal(selection.camera.ySign, -1); assert.equal(selection.bounds.length, 34);
    assert.equal(core.global, false);
    assert.ok(core.words.reduce((a, b) => a + b, 0) > 0);
    assert.equal(transition.words.reduce((a, b) => a + b, 0) * 64, report.selectedPixels);
    assert.deepEqual(bytes(transition.words), await load('demand.bin')); assert.deepEqual(bytes(transition.weights), await load('weights.bin'));
    for (let p = 0; p < N; p++) {
      const tile = Math.floor(Math.floor(p / W) / 8) * (W / 8) + Math.floor((p % W) / 8), weight = weightAt(transition.weights, p);
      if (core.words[tile]) assert.equal(weight, 1);
      if (weight > 0) assert.ok(selected(p));
    }
    // Listed character/sphere/lamp bounds do not certify reflected visibility.
  });

  test(`${label}: every pixel's actual Glossy metadata controls source routing and positive split/virtual-depth output`, async () => {
    const names = ['compact', 'glossy-eligibility', 'primary', 'sharp', 'base', 'reflection', 'reflection-depth', 'status'];
    const data = Object.fromEntries(await Promise.all(names.map(async n => [n, await load(n + '.bin')])));
    const tiles = JSON.parse(await load('tiles.json')), seen = new Uint8Array(N), counts = {};
    assert.equal(data.compact.length, N * 64); assert.equal(data['glossy-eligibility'].length, N * 16);
    let certified = 0, uncovered = 0, maxSplitError = 0, maxVirtualDifference = 0, offset = 0;
    for (const { tile: [x, y, w, height], offset: at } of tiles) {
      assert.equal(at, offset); offset += w * height * 64;
      for (let q = 0; q < w * height; q++) {
        const p = (y + Math.floor(q / w)) * W + x + q % w, index = at / 64 + q;
        assert.equal(seen[p], 0); seen[p] = 1;
        const c = (row, component) => data.compact.readFloatLE((index * 16 + row * 4 + component) * 4);
        for (let i = 0; i < 16; i++) assert.ok(Number.isFinite(data.compact.readFloatLE(index * 64 + i * 4)));
        const sourceState = c(2, 3);
        let expectedState = sourceState; assert.ok([-1, 0, 1, 2].includes(expectedState));
        if (sourceState >= 0) assert.equal(c(0, 3), f(data.primary, p, 3));
        if (sourceState === 1) {
          assert.ok(c(3, 3) >= 0 && c(3, 3) <= 1);
          close(Math.hypot(c(3, 0), c(3, 1), c(3, 2)), c(1, 3), 2e-5 + c(1, 3) * 2e-6);
          for (let channel = 0; channel < 3; channel++) {
            assert.ok(c(0, channel) >= 0 && c(1, channel) >= 0);
            close(c(0, channel) + c(1, channel), c(2, channel), 2e-5 + Math.abs(c(2, channel)) * 3e-6);
          }
        } else if (sourceState >= 0) {
          for (let channel = 0; channel < 4; channel++) { assert.equal(c(1, channel), 0); assert.equal(c(3, channel), 0); }
          for (let channel = 0; channel < 3; channel++) assert.equal(c(0, channel), c(2, channel));
        }
        const eligibility = Array.from({ length: 4 }, (_, j) => f(data['glossy-eligibility'], index, j));
        assert.ok(eligibility.every(Number.isFinite)); assert.ok([0, 1].includes(eligibility[0])); assert.ok([0, 1].includes(eligibility[1]));
        assert.equal(eligibility[3], 0);
        if (!eligibility[1]) assert.equal(eligibility[2], 0);
        else assert.ok(Number.isInteger(eligibility[2]) && eligibility[2] >= 1 && eligibility[2] <= 6);
        if (expectedState >= 0 && (eligibility[0] !== 1 || eligibility[1] !== 0)) expectedState = 3;
        const state = f(data.status, p, 0); assert.equal(state, expectedState);
        // Status4 is a live comparison against the unsaved pre-Glossy HDR.
        // These captures contain none; do not pretend that input is retained.
        counts[state] = (counts[state] ?? 0) + 1;
        if (state >= 2 && !selected(p)) uncovered++;
        assert.equal(f(data.status, p, 1), c(3, 3)); assert.equal(f(data.status, p, 2), f(data.primary, p, 3));
        for (const name of ['base', 'reflection']) assert.equal(data[name].readUInt16LE(p * 8 + 6), data.sharp.readUInt16LE(p * 8 + 6));
        if (state === 1) {
          certified++; assert.equal(eligibility[1], 0); assert.ok(c(3, 3) >= 0 && c(3, 3) <= 1);
          assert.equal(f(data['reflection-depth'], p, 3), c(1, 3)); assert.equal(f(data.status, p, 3), c(1, 3));
          const radial = Math.hypot(c(3, 0), c(3, 1), c(3, 2));
          close(radial, c(1, 3), 2e-5 + radial * 2e-6);
          maxVirtualDifference = Math.max(maxVirtualDifference, Math.abs(c(1, 3) - f(data.primary, p, 3)));
        } else {
          assert.equal(f(data['reflection-depth'], p, 3), selection.camera.focusDistance);
          assert.equal(f(data.status, p, 3), selection.camera.focusDistance);
        }
        for (let channel = 0; channel < 3; channel++) {
          const b = half(data.base, p, channel), r = half(data.reflection, p, channel), sharp = half(data.sharp, p, channel);
          assert.ok(Number.isFinite(sharp) && b >= 0 && r >= 0);
          if (state === 1) {
            halfConversion(data.base.readUInt16LE(p * 8 + channel * 2), c(0, channel));
            halfConversion(data.reflection.readUInt16LE(p * 8 + channel * 2), c(1, channel));
            close(c(0, channel) + c(1, channel), c(2, channel), 2e-5 + Math.abs(c(2, channel)) * 3e-6);
          } else {
            assert.equal(data.base.readUInt16LE(p * 8 + channel * 2), data.sharp.readUInt16LE(p * 8 + channel * 2));
            assert.equal(r, 0);
          }
          const err = Math.abs(b + r - sharp); maxSplitError = Math.max(maxSplitError, err);
          assert.ok(err <= .003 + Math.abs(sharp) * .002);
        }
      }
    }
    assert.equal(offset, N * 64); assert.ok(seen.every(v => v === 1)); assert.deepEqual(counts, report.counts);
    assert.equal(certified, report.certified); assert.equal(uncovered, report.uncoveredUnsupported); assert.equal(uncovered, 0);
    assert.equal(maxSplitError, report.maxSplitError); assert.equal(maxVirtualDifference, report.maxVirtualDifference);
  });

  test(`${label}: dense/sparse physical means, hybrid mixing/alpha and all image error metrics reconstruct from retained floats`, async () => {
    const names = ['physical-mean', 'sparse-physical-mean', 'baseline', 'candidate', 'hybrid', 'sharp'];
    const data = Object.fromEntries(await Promise.all(names.map(async n => [n, await load(n + '.bin')])));
    let selectedPixels = 0, quantizationSquare = 0, maxQuantization = 0;
    const metrics = Object.fromEntries(['baseline', 'candidate', 'hybrid'].map(k => [k, { square: 0, max: 0 }]));
    for (let p = 0; p < N; p++) {
      const active = selected(p), weight = weightAt(transition.weights, p); selectedPixels += active;
      assert.equal(f(data['physical-mean'], p, 3), 64); assert.equal(f(data['sparse-physical-mean'], p, 3), active ? 64 : 0);
      if (active) assert.deepEqual(data['physical-mean'].subarray(p * 16, p * 16 + 16), data['sparse-physical-mean'].subarray(p * 16, p * 16 + 16));
      else assert.ok(data['sparse-physical-mean'].subarray(p * 16, p * 16 + 16).every(v => v === 0));
      for (const key of ['baseline', 'candidate', 'hybrid']) assert.equal(data[key].readUInt16LE(p * 8 + 6), data.sharp.readUInt16LE(p * 8 + 6));
      for (let c = 0; c < 3; c++) {
        const reference = f(data['physical-mean'], p, c); assert.ok(Number.isFinite(reference) && reference >= 0);
        const quantization = Math.abs(reference) * 2 ** -24 + 2 ** -149;
        quantizationSquare += quantization ** 2; maxQuantization = Math.max(maxQuantization, quantization);
        for (const key of ['baseline', 'candidate', 'hybrid']) {
          const value = half(data[key], p, c); assert.ok(Number.isFinite(value));
          const error = Math.abs(value - reference); metrics[key].square += error ** 2; metrics[key].max = Math.max(metrics[key].max, error);
        }
        const fallback = half(data.candidate, p, c), actual = half(data.hybrid, p, c);
        if (weight === 0) assert.equal(data.hybrid.readUInt16LE(p * 8 + c * 2), data.candidate.readUInt16LE(p * 8 + c * 2));
        else if (weight === 1) halfConversion(data.hybrid.readUInt16LE(p * 8 + c * 2), reference);
        else close(actual, fallback * (1 - weight) + reference * weight, 2e-7 + .001 * Math.abs(fallback * (1 - weight) + reference * weight));
      }
    }
    assert.equal(selectedPixels, report.selectedPixels);
    // Reports use the live F64 mean; retained mean is F32. Bound only that
    // serialization difference, rather than loosening image-error thresholds.
    for (const key of Object.keys(metrics)) {
      close(Math.sqrt(metrics[key].square / (N * 3)), report[key].rmse, Math.sqrt(quantizationSquare / (N * 3)) + 1e-12);
      close(metrics[key].max, report[key].max, maxQuantization + 1e-12);
    }
    const retainedSamples = Object.keys(report.pins).filter(k => /^physical-sample\d+\.bin$/.test(k));
    assert.deepEqual(retainedSamples, ['physical-sample0.bin', 'physical-sample31.bin', 'physical-sample63.bin']);
    for (const [i, name] of retainedSamples.entries()) {
      const sample = await load(name); assert.equal(sample.length, N * 8); assert.equal(sha(sample), report.referenceSamplePins[i]);
      for (let p = 0; p < N; p++) for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(half(sample, p, c)));
    }
    // Three samples cannot independently rebuild the 64-sample mean. These
    // tests verify retained mean arithmetic/plumbing, not image quality or FPS.
  });
}

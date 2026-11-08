import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';
import { planOpticalGeometryDemand, planOpticalGeometryTransition } from '../engine/render/optical-geometry-demand.mjs';
import { createOpticalHybridCompositeWGSL } from '../shaders/webgpu/optical-hybrid-composite.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';

const W = 512, H = 320, N = W * H;
const roots = Object.fromEntries(['authored', 'downward'].map(label => [label, createOpticalEvidenceReader(
  new URL(`../docs/evidence/optical-hybrid-geometry-20261108/${label}/`, import.meta.url))]));
const load = async (label, name) => (await roots[label]).readArtifact(name);
const report = async label => JSON.parse(await load(label, 'report.json'));
const text = b => b.toString().replaceAll('\r\n', '\n');
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const sha = b => createHash('sha256').update(b).digest('hex');
const median = values => { const v = [...values].sort((a, b) => a - b); return (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
const tileAt = p => Math.floor(Math.floor(p / W) / 8) * (W / 8) + Math.floor((p % W) / 8);

async function plans(label) {
  const selection = JSON.parse(await load(label, 'selection.json'));
  const core = planOpticalGeometryDemand({ camera: selection.camera, bounds: selection.bounds });
  const transition = planOpticalGeometryTransition({ plan: core, transitionPixels: 16 });
  return { selection, core, transition };
}
function weightAt(weights, p) {
  const qx = (p % W + .5) / 8 - .5, qy = (Math.floor(p / W) + .5) / 8 - .5;
  const bx = Math.floor(qx), by = Math.floor(qy), fx = qx - bx, fy = qy - by;
  let value = 0;
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const xx = Math.max(0, Math.min(W / 8 - 1, bx + x)), yy = Math.max(0, Math.min(H / 8 - 1, by + y));
    value += weights[yy * (W / 8) + xx] * (x ? fx : 1 - fx) * (y ? fy : 1 - fy);
  }
  return value;
}

for (const label of ['authored', 'downward']) {
  test(`${label}: all artifacts/current source pins authenticate; no image/FPS acceptance and all owners retire`, async () => {
    const a = await roots[label], r = await report(label);
    for (const name of Object.keys(a.index.artifacts)) await load(label, name);
    for (const [name, pin] of Object.entries(r.pins)) {
      const retained = a.index.artifacts[name]; assert.ok(retained, name);
      for (const key of ['bytes', 'sha256', 'storedBytes', 'storedSha256']) assert.equal(retained[key], pin[key]);
    }
    for (const name of Object.keys(r.pins).filter(n => n.startsWith('source-'))) {
      const path = name.slice(7, -4).replaceAll('__', '/');
      assert.equal(text(await load(label, name)), text(await readFile(new URL('../' + path, import.meta.url))), path);
    }
    for (const path of Object.keys(a.index.sources ?? {}))
      assert.equal(text(await a.readSource(path)), text(await readFile(new URL('../' + path, import.meta.url))), path);
    assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
    assert.equal(r.width, W); assert.equal(r.height, H); assert.equal(r.samples, 64); assert.equal(r.cameraCase, label);
    for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(r[flag], false);
    assert.match(r.scope, /Not whole-scene completeness/);
    assert.equal(r.hostAfter.resources, 0); assert.equal(r.hostAfter.transport.recordBytes, 0);
    assert.equal(r.hostAfter.inputs.bytes, 0); assert.equal(r.transportAfter.recordBytes, 0); assert.equal(r.dofAfter.retainedBytes, 0);
  });

  test(`${label}: camera/listed character-plus-sphere bounds reconstruct exact core, coarse weights and expanded demand`, async () => {
    const { selection, core, transition } = await plans(label), r = await report(label);
    const uniform = await load(label, 'uniform.bin'), axis = start => [0, 1, 2].map(i => uniform.readFloatLE((start + i) * 4));
    assert.deepEqual(selection.camera.position, axis(4)); assert.deepEqual(selection.camera.forward, axis(72));
    assert.deepEqual(selection.camera.right, axis(76)); assert.deepEqual(selection.camera.up, axis(80));
    assert.equal(selection.camera.fov, uniform.readFloatLE(28)); assert.equal(selection.camera.apertureDiameter, uniform.readFloatLE(40));
    assert.equal(selection.camera.focusDistance, uniform.readFloatLE(44)); assert.equal(selection.camera.ySign, -1);
    const fixture = await loadOpticalLabMotionFrames(), frame = fixture.frames[r.frame - 1], data = frame.buildBvh();
    assert.deepEqual(selection.bounds[0], { min: [...data.subarray(0, 3)], max: [...data.subarray(4, 7)] });
    assert.equal(r.hostAfter.latestBvhSha256, sha(bytes(data)));
    const scene = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
    const spheres = await scene.readArtifact('executed-binding1.bin'), count = uniform.readFloatLE(27 * 4);
    assert.equal(count, 31); assert.equal(selection.bounds.length, 32); assert.equal(r.listedBounds, 32);
    for (let i = 0; i < count; i++) {
      const center = [0, 1, 2].map(c => spheres.readFloatLE(i * 64 + c * 4)), radius = spheres.readFloatLE(i * 64 + 12);
      assert.deepEqual(selection.bounds[i + 1], { min: center.map(v => v - radius), max: center.map(v => v + radius) });
    }
    for (const [key, value] of Object.entries(core)) if (key !== 'words') assert.deepEqual(selection[key], value, key);
    assert.equal(core.global, false); assert.equal(core.portableWgslCertificate, false);
    assert.deepEqual(await load(label, 'core-demand.bin'), bytes(core.words));
    assert.deepEqual(await load(label, 'demand.bin'), bytes(transition.words));
    assert.deepEqual(await load(label, 'weights.bin'), bytes(transition.weights));
    assert.equal(transition.words.reduce((s, v) => s + v, 0), r.selectedTiles);
    assert.equal(core.words.reduce((s, v) => s + v, 0), r.coreTiles);
    assert.equal(r.selectedPixels, r.selectedTiles * 64); assert.equal(r.totalTiles, N / 64);
    for (let p = 0; p < N; p++) {
      const weight = weightAt(transition.weights, p);
      if (core.words[tileAt(p)]) assert.equal(weight, 1);
      if (weight > 0) assert.equal(transition.words[tileAt(p)], 1);
    }
    // These bounds contain no floor/wall/light receiver support. Reflection
    // virtual-depth shape and unlisted geometry are not certified by this mask.
  });

  test(`${label}: selected physical samples match sibling canonical references; means retain counts but no forged full-64 replay`, async () => {
    const r = await report(label), { transition } = await plans(label);
    const sibling = await createOpticalEvidenceReader(new URL(`../docs/evidence/dof-radiance-reuse-rejected-20261108/${label}/`, import.meta.url));
    assert.deepEqual(await load(label, 'uniform.bin'), await sibling.readArtifact('uniform.bin'));
    let compared = 0;
    for (const sample of [0, 31, 63]) {
      const actual = await load(label, `sample${sample}.bin`), reference = await sibling.readArtifact(`sample${sample}-reference.bin`);
      assert.equal(actual.length, N * 8); assert.equal(reference.length, N * 8);
      for (let p = 0; p < N; p++) if (transition.words[tileAt(p)]) {
        assert.deepEqual(actual.subarray(p * 8, p * 8 + 8), reference.subarray(p * 8, p * 8 + 8)); compared += 4;
      }
    }
    assert.equal(compared, r.exactSampleComponents); assert.equal(compared, r.selectedPixels * 4 * 3);
    const mean = await load(label, 'mean.bin'), reference = await sibling.readArtifact('mean-reference.bin');
    assert.equal(mean.length, N * 16); assert.equal(reference.length, N * 16); let maximumError = 0;
    for (let p = 0; p < N; p++) {
      const selected = transition.words[tileAt(p)] === 1;
      assert.equal(mean.readFloatLE(p * 16 + 12), selected ? 64 : 0);
      for (let c = 0; c < 3; c++) {
        const actual = mean.readFloatLE(p * 16 + c * 4), expected = reference.readFloatLE(p * 16 + c * 4);
        assert.ok(Number.isFinite(actual) && Number.isFinite(expected));
        if (selected) {
          const error = Math.abs(actual - expected);
          assert.ok(error <= 2e-5 + 2e-6 * Math.abs(expected)); maximumError = Math.max(maximumError, error);
        } else assert.equal(actual, 0);
      }
    }
    assert.equal(maximumError, r.maximumMeanError);
    // The fresh full-64 F64 oracle ran live. Only 3 raw samples are retained;
    // this receipt cannot independently rebuild that complete sample mean.
  });

  test(`${label}: final bilinear blend preserves every fallback alpha bit and exact endpoint RGB`, async () => {
    const { transition } = await plans(label), r = await report(label);
    const result = await load(label, 'hybrid.bin'), resolved = await load(label, 'resolved.bin'), fallback = await load(label, 'fallback.bin');
    for (const b of [result, resolved, fallback]) assert.equal(b.length, N * 8);
    let outside = 0;
    for (let p = 0; p < N; p++) {
      const at = p * 8, weight = weightAt(transition.weights, p);
      assert.ok(weight >= 0 && weight <= 1);
      assert.equal(result.readUInt16LE(at + 6), fallback.readUInt16LE(at + 6));
      assert.equal(resolved.readUInt16LE(at + 6), fallback.readUInt16LE(at + 6));
      assert.ok(Number.isFinite(decodeHalf(fallback.readUInt16LE(at + 6))));
      for (let c = 0; c < 3; c++) {
        const a = resolved.readUInt16LE(at + c * 2), b = fallback.readUInt16LE(at + c * 2), actual = result.readUInt16LE(at + c * 2);
        assert.ok([a, b, actual].every(v => Number.isFinite(decodeHalf(v))));
        if (weight === 0) { assert.equal(actual, b); outside++; }
        else if (weight === 1) assert.equal(actual, a);
        else {
          const expected = decodeHalf(b) * (1 - weight) + decodeHalf(a) * weight;
          assert.ok(Math.abs(decodeHalf(actual) - expected) <= 2e-7 + .001 * Math.abs(expected));
        }
      }
    }
    assert.equal(outside, r.outsideComponents); assert.ok(outside > 0);
  });

  test(`${label}: raw 49 intervals reproduce A/B/A cohorts and full-64 scope without frame/FPS admission`, async t => {
    const r = await report(label), times = await load(label, 'times.bin'); assert.equal(times.length, 98 * 8);
    assert.deepEqual(r.profile, { fixedDensePreparation: 32, cohortSamples: 16, cohortWarmups: 4 });
    const milliseconds = []; let previousEnd = 0n;
    for (let i = 0; i < 49; i++) {
      const start = times.readBigUInt64LE(i * 16), end = times.readBigUInt64LE(i * 16 + 8);
      assert.ok(start >= previousEnd && end > start && end - start < 120000000000n);
      milliseconds.push(Number(end - start) / 1e6); previousEnd = end;
    }
    assert.deepEqual(milliseconds, r.milliseconds);
    const medians = [0, 16, 32].map(start => median(milliseconds.slice(start + 4, start + 16)));
    const refs = (medians[0] + medians[2]) / 2;
    const drift = Math.abs(medians[0] - medians[2]) / refs, gain = (refs - medians[1]) / refs;
    assert.ok(Number.isFinite(drift) && Number.isFinite(gain));
    t.diagnostic(JSON.stringify({ mediansMs: medians, driftOverMeanReferences: drift, gainOverMeanReferences: gain,
      full64WithReadbackCopiesMs: milliseconds[48], performanceAccepted: false,
      scope: 'A/B/A excludes cache preparation/resolve/blend. Full64 includes sample copies; not total hybrid frame or FPS.' }));
  });
}

test('both views execute literal current accumulate/resolve/blend factories without runtime activation', async () => {
  const h = await loadRayTransport('glass');
  for (const label of ['authored', 'downward']) {
    assert.equal((await load(label, 'accumulate.wgsl')).toString(), h.ray.createRayApertureAccumulateWGSL());
    assert.equal((await load(label, 'resolve.wgsl')).toString(), h.ray.createRayApertureResolveWGSL());
    assert.equal((await load(label, 'hybrid-composite.wgsl')).toString(), createOpticalHybridCompositeWGSL());
  }
});

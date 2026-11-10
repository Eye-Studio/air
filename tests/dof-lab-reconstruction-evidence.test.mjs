// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { createLabSparseGather } from '../tools/dof-lab-reconstruction-gpu.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import {restoreHistoricalOpticsSafety} from './helpers/optics-safety-source-revision.mjs';

const root = new URL('../docs/evidence/dof-actual-lab-reconstruction-qualified-20261108/', import.meta.url);
const reader = createOpticalEvidenceReader(root);
const sha = b => createHash('sha256').update(b).digest('hex');
const sourceText = bytes => restoreHistoricalOpticsSafety(bytes);
const W = 512, H = 320, N = W * H;
const load = async name => (await reader).readArtifact(name);
const report = async role => JSON.parse(await load(`${role}/report.json`));
const median = values => { const s = [...values].sort((a, b) => a - b); return (s[3] + s[4]) / 2; };

test('entry-v0 historical: all archived bytes authenticate and both original report pin maps remain intact', async () => {
  const r = await reader;
  for (const name of Object.keys(r.index.artifacts)) await load(name);
  for (const role of ['sharp', 'reconstruction']) {
    const value = await report(role);
    assert.equal(value.executionPassed, true); assert.equal(value.width, W); assert.equal(value.height, H);
    assert.deepEqual(value.errors, []);
    for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) {
      assert.equal(value[flag], false); assert.equal(r.index[flag], false);
    }
    for (const [name, pin] of Object.entries(value.pins)) {
      const entry = r.index.artifacts[`${role}/${name}`];
      assert.equal(entry.bytes, pin.bytes); assert.equal(entry.sha256, pin.sha256);
    }
  }
  assert.deepEqual(await load('reconstruction/input-report.json'), await load('sharp/report.json'));
  assert.equal((await report('reconstruction')).ownerAfter.retainedBytes, 0);
  assert.equal((await report('sharp')).afterDispose.recordBytes, 0);
  assert.ok(r.index.uniqueBlobs < Object.keys(r.index.artifacts).length);
  assert.ok(r.index.rawInputBytes <= 256 * 1024 ** 2);
  assert.equal(r.index.packerSha256, sha(await readFile(new URL('../tools/pack-optical-lab-reconstruction.mjs', import.meta.url))));
  const inherited = Object.entries(r.index.artifacts).filter(([, pin]) => pin.file.startsWith('../'));
  assert.ok(inherited.length > 0); assert.equal(inherited.length, r.index.sharedArtifacts);
  const parent = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
  const parentPins = Object.entries(parent.index.artifacts);
  for (const [name, pin] of inherited) {
    const match = parentPins.find(([, p]) => p.sha256 === pin.sha256 && p.bytes === pin.bytes);
    assert.ok(match, name);
    assert.deepEqual(await load(name), await parent.readArtifact(match[0]));
  }
});

test('entry-v0 historical: all 150 timestamp packets independently reconstruct ten intervals and warm-two medians', async t => {
  const value = await report('reconstruction'); assert.equal(value.records.length, 15);
  const medians = [];
  for (const record of value.records) {
    assert.equal(record.warmups, 2); assert.equal(record.intervalsMs.length, 10);
    const intervals = [];
    for (let repeat = 0; repeat < 10; repeat++) {
      const raw = await load(`reconstruction/frame${record.frame}-${record.method}${record.mode}-time${repeat}.bin`);
      assert.equal(raw.length, record.labels.length * 16); assert.ok(record.labels.length <= 16);
      let previous = 0n;
      for (let pass = 0; pass < record.labels.length; pass++) {
        const start = raw.readBigUInt64LE(pass * 16), end = raw.readBigUInt64LE(pass * 16 + 8);
        assert.ok(start >= previous && end >= start); previous = end;
      }
      const ns = previous - raw.readBigUInt64LE(0); assert.ok(ns < 120000000000n);
      intervals.push(Number(ns) / 1e6);
    }
    assert.deepEqual(intervals, record.intervalsMs);
    assert.ok(Number.isFinite(median(intervals.slice(2)))); // Zero quantized samples are NOT discarded.
    medians.push({ frame: record.frame, operator: `${record.method}${record.mode}`, medianMs: median(intervals.slice(2)) });
    assert.equal(record.labels.length, record.method === 'sparse' ? 1 : 10);
  }
  t.diagnostic(JSON.stringify({ rawDerivedWarmTwoMedians: medians, performanceAccepted: false }));
});

test('entry-v0 historical: same sharp inputs, finite RGB and exact source alpha; split selectors are one operator', async () => {
  const value = await report('reconstruction');
  for (const frame of [16, 32, 48]) {
    const color = await load(`sharp/frame${frame}-color.bin`);
    assert.equal(color.length, N * 8);
    for (const [suffix, source] of [['input-color', 'color'], ['input-depth', 'depth'], ['uniform', 'uniform'], ['material', 'material']])
      assert.deepEqual(await load(`reconstruction/frame${frame}-${suffix}.bin`), await load(`sharp/frame${frame}-${source}.bin`));
    const outputs = new Map();
    for (const record of value.records.filter(r => r.frame === frame)) {
      const name = `${record.method}${record.mode}`, raw = await load(`reconstruction/frame${frame}-${name}.bin`);
      assert.equal(raw.length, color.length); assert.equal(sha(raw), record.outputSha256);
      for (let p = 0; p < N; p++) {
        assert.equal(raw.readUInt16LE(p * 8 + 6), color.readUInt16LE(p * 8 + 6));
        assert.ok(Number.isFinite(decodeHalf(raw.readUInt16LE(p * 8 + 6))));
        for (let c = 0; c < 3; c++) {
          assert.ok(Number.isFinite(decodeHalf(color.readUInt16LE(p * 8 + c * 2))));
          assert.ok(Number.isFinite(decodeHalf(raw.readUInt16LE(p * 8 + c * 2))));
        }
      }
      outputs.set(name, raw);
    }
    assert.deepEqual(outputs.get('split1'), outputs.get('split2'));
    assert.deepEqual(outputs.get('split1'), outputs.get('split3'));
    assert.notDeepEqual(outputs.get('sparse1'), outputs.get('split1'));
    assert.notDeepEqual(outputs.get('split1'), color);
  }
});

test('entry-v0 historical: focused character-center witness retains depth and aperture, and exactly preserves center RGB', async () => {
  const value = await report('reconstruction');
  for (const frame of [16, 32, 48]) {
    const material = await load(`sharp/frame${frame}-material.bin`), depth = await load(`sharp/frame${frame}-depth.bin`);
    const color = await load(`sharp/frame${frame}-color.bin`), uniform = await load(`sharp/frame${frame}-uniform.bin`);
    const r = value.records.find(r => r.frame === frame && r.method === 'focused');
    const bounds = [W, H, -1, -1];
    for (let p = 0; p < N; p++) if ((Math.round(decodeHalf(material.readUInt16LE(p * 8 + 4))) & 2) !== 0) {
      const x = p % W, y = Math.floor(p / W);
      bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
    }
    assert.ok(bounds[2] >= bounds[0]);
    const pixel = [Math.round((bounds[0] + bounds[2]) / 2), Math.round((bounds[1] + bounds[3]) / 2)];
    assert.deepEqual(r.focusPixel, pixel); const p = pixel[1] * W + pixel[0];
    assert.ok(Math.round(decodeHalf(material.readUInt16LE(p * 8 + 4))) & 2);
    assert.equal(r.focusDepth, depth.readFloatLE(p * 16 + 12)); assert.ok(r.focusDepth > 0);
    assert.equal(r.optics.focusDistance, r.focusDepth); assert.equal(uniform.readFloatLE(44), 4);
    assert.equal(r.optics.apertureDiameter, uniform.readFloatLE(40));
    assert.equal(r.optics.apertureDiameter, Math.fround(.3));
    const output = await load(`reconstruction/frame${frame}-focused3.bin`);
    assert.deepEqual(output.subarray(p * 8, p * 8 + 6), color.subarray(p * 8, p * 8 + 6));
  }
});

test('entry-v0 historical: executed source snapshots and generated shader bodies match current factories without exemptions', async () => {
  const h = await loadRayTransport('glass');
  const factories = { prefilter: 'createRayDofCoherentPrefilterWGSL', reduce: 'createRayDofCoherentReduceWGSL',
    gather: 'createRayDofSplitGatherWGSL', coarseGather: 'createRayDofSplitCoarseGatherWGSL',
    reconstruct: 'createRayDofSplitReconstructWGSL', composite: 'createRayDofCompositeWGSL' };
  for (const [name, factory] of Object.entries(factories))
    assert.equal((await load(`reconstruction/${name}.wgsl`)).toString(), h.ray[factory]());
  assert.equal((await load('reconstruction/sparse.wgsl')).toString(), restoreHistoricalOpticsSafety(createLabSparseGather(h)));
  const sparse = (await load('reconstruction/sparse.wgsl')).toString();
  for (const name of ['proDepthAt', 'proClampPixel', 'proGatherSample', 'proScreenDofColor'])
    assert.equal(h.builder.functionRange(sparse, name).text, restoreHistoricalOpticsSafety(h.builder.functionRange(h.ray.createRayFinishDofWGSL(), name).text));
  for (const name of ['thinLensCocRadius', 'proCocPixels'])
    assert.equal(h.builder.functionRange(sparse, name).text, h.builder.functionRange(h.ray.createRayFocusMetadataWGSL(), name).text);
  for (const role of ['sharp', 'reconstruction']) {
    const value = await report(role);
    for (const name of Object.keys(value.pins).filter(n => n.startsWith('source-'))) {
      const path = name.slice(7, -4).replaceAll('__', '/');
      assert.equal(sourceText(await load(`${role}/${name}`)), sourceText(await readFile(new URL('../' + path, import.meta.url))), path);
    }
    assert.equal(sourceText(await load(`${role}/tool-source.mjs.txt`)), sourceText(await readFile(new URL(role === 'sharp'
      ? '../tools/optical-lab-sharp-gpu.mjs' : '../tools/dof-lab-reconstruction-gpu.mjs', import.meta.url))));
  }
  const scoped = withApertureLensState(withCharacterBvhVisibility(h));
  const graph = createApertureTransportGraph({ h: scoped, params: (await report('sharp')).params,
    features: { reflections: true, glossy: true } });
  assert.equal((await load('sharp/primary.wgsl')).toString(), graph.primary);
  assert.equal((await load('sharp/center.wgsl')).toString(), graph.centerPrimary);
  for (const role of graph.roles) for (const [name, code] of Object.entries(role.graph.files))
    assert.equal((await load(`sharp/${role.id}-${name}.wgsl`)).toString(), code);
});

test('entry-v0 historical: actual BVH, uniforms and scene bindings match original scheduling Lab; all stored lenses are zero', async () => {
  const original = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
  assert.deepEqual(await load('sharp/input-index.json'), original.indexBytes);
  for (const name of ['executed-binding1.bin', 'executed-binding6.bin', 'executed-binding12.bin',
    'input-input-scene-binding16.bin', 'input-input-scene-binding17.bin', 'input-input-dummy-texture.bin',
    'input-texture-color.png', 'input-texture-normal.png', 'input-texture-roughness.png', 'lab-texture13.png', 'lab-texture14.jpg'])
    assert.deepEqual(await load(`sharp/input-${name}`), await original.readArtifact(name));
  for (const frame of [16, 32, 48]) {
    const uniform = await original.readArtifact(`frame${frame}-uniform.bin`);
    assert.deepEqual(await load(`sharp/frame${frame}-uniform.bin`), uniform);
    assert.deepEqual(await load(`sharp/input-frame${frame}-bvh.bin`), await original.readArtifact(`frame${frame}-bvh.bin`));
    const lens = await load(`sharp/frame${frame}-lens-state.bin`), depth = await load(`sharp/frame${frame}-depth.bin`);
    assert.equal(lens.length, N * 8); assert.equal(depth.length, N * 16);
    for (let p = 0; p < N; p++) {
      assert.equal(lens.readUInt16LE(p * 8 + 4), 0); assert.equal(lens.readUInt16LE(p * 8 + 6), 0);
      for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(depth.readFloatLE(p * 16 + c * 4)));
      assert.ok(depth.readFloatLE(p * 16 + 12) > 0);
    }
  }
});

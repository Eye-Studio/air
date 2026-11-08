// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { planCharacterBackground } from '../engine/render/character-background-plan.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withCharacterBackgroundPrimary } from '../shaders/webgpu/character-background-primary.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';

const W = 512, H = 320, N = W * H;
const reader = createOpticalEvidenceReader(new URL('../docs/evidence/dof-hidden-character-20261108/', import.meta.url));
const load = async name => (await reader).readArtifact(name);
const report = load('report.json').then(b => JSON.parse(b));
const sourceText = b => b.toString().replaceAll('\r\n', '\n');

test('entry-v0 historical: all retained artifacts and source pins authenticate, report gates stay producer-only, resources retire', async () => {
  const archive = await reader, r = await report;
  for (const name of Object.keys(archive.index.artifacts)) await load(name);
  for (const path of Object.keys(archive.index.sources)) {
    const stored = await archive.readSource(path);
    assert.equal(sourceText(stored), sourceText(await readFile(new URL('../' + path, import.meta.url))), path);
  }
  for (const [name, pin] of Object.entries(r.pins)) {
    assert.equal(archive.index.artifacts[name].bytes, pin.bytes);
    assert.equal(archive.index.artifacts[name].sha256, pin.sha256);
  }
  assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
  assert.equal(r.width, W); assert.equal(r.height, H);
  assert.deepEqual(r.records.map(x => x.frame), [16, 32, 48, 64]);
  for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(r[flag], false);
  assert.match(r.scope, /not completed DOF composition/);
  assert.equal(r.hostAfter.resources, 0); assert.equal(r.hostAfter.transport.recordBytes, 0);
  assert.equal(r.hostAfter.inputs.bytes, 0); assert.equal(r.backgroundAfter.recordBytes, 0);
});

test('entry-v0 historical: sparse/dense/sparse exactness, demand tile union and farther revealed surfaces rederive from raw flags/depth', async () => {
  const r = await report;
  for (const record of r.records) {
    const f = record.frame;
    const mainDepth = await load(`frame${f}-main-depth.bin`), mainMaterial = await load(`frame${f}-main-material.bin`);
    const mask = await load(`frame${f}-demand.bin`);
    assert.equal(mainDepth.length, N * 16); assert.equal(mainMaterial.length, N * 8); assert.equal(mask.length, N / 16);
    const outputs = [];
    for (const label of ['sparse-before', 'dense', 'sparse-after']) {
      outputs.push(Object.fromEntries(await Promise.all(['color', 'depth', 'material'].map(async kind =>
        [kind, await load(`frame${f}-${label}-${kind}.bin`)]))));
    }
    for (const candidate of outputs.slice(1)) for (const kind of ['color', 'depth', 'material'])
      assert.deepEqual(candidate[kind], outputs[0][kind], `${f}/${kind}`);
    const bg = outputs[0]; assert.equal(bg.color.length, N * 8);
    assert.equal(bg.depth.length, N * 16); assert.equal(bg.material.length, N * 8);
    const expectedTiles = new Uint32Array(N / 64); let characters = 0, changed = 0;
    for (let p = 0; p < N; p++) {
      const flags = decodeHalf(mainMaterial.readUInt16LE(p * 8 + 4)); assert.ok(Number.isFinite(flags));
      const character = (Math.round(flags) & 2) !== 0;
      if (character) {
        characters++; const x = p % W, y = Math.floor(p / W);
        expectedTiles[Math.floor(y / 8) * (W / 8) + Math.floor(x / 8)] = 1;
      }
      assert.equal(Math.round(decodeHalf(bg.material.readUInt16LE(p * 8 + 4))) & 2, 0);
      const before = mainDepth.readFloatLE(p * 16 + 12), after = bg.depth.readFloatLE(p * 16 + 12);
      assert.ok(Number.isFinite(before) && Number.isFinite(after) && before > 0 && after > 0);
      if (character) { assert.ok(after > before); changed++; }
      else {
        assert.deepEqual(bg.depth.subarray(p * 16, p * 16 + 16), mainDepth.subarray(p * 16, p * 16 + 16));
        assert.deepEqual(bg.material.subarray(p * 8, p * 8 + 8), mainMaterial.subarray(p * 8, p * 8 + 8));
      }
      for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(decodeHalf(bg.color.readUInt16LE(p * 8 + c * 2))));
    }
    let demanded = 0;
    for (let i = 0; i < expectedTiles.length; i++) { assert.equal(mask.readUInt32LE(i * 4), expectedTiles[i]); demanded += expectedTiles[i]; }
    assert.ok(demanded > 0 && demanded < expectedTiles.length);
    assert.equal(demanded, record.demandedTiles); assert.equal(characters, record.characterPixels);
    assert.equal(changed, record.changedVisibility); assert.equal(changed, characters);
  }
});

test('entry-v0 historical: original three views stay unchanged; downward witness isolates only primary visibility and retains secondary effects', async () => {
  const { frames } = await loadOpticalLabMotionFrames(), r = await report;
  for (const record of r.records) {
    const f = record.frame, frame = frames[f - 1], uniform = await load(`frame${f}-uniform.bin`);
    const expected = Buffer.from(frame.uniform);
    if (f === 64) {
      const pitch = 20 * Math.PI / 180;
      for (const [word, values] of [[72, [0, -Math.sin(pitch), Math.cos(pitch)]], [80, [0, Math.cos(pitch), Math.sin(pitch)]]])
        values.forEach((v, i) => expected.writeFloatLE(v, (word + i) * 4));
      assert.equal(record.cameraCase, 'downward-shadow-witness');
    } else assert.equal(record.cameraCase, 'authored');
    assert.deepEqual(uniform, expected);
    assert.deepEqual(planCharacterBackground({ bvh: frame.buildBvh(), uniform }), record.policy);
    assert.equal(record.policy.admitted, true);
    const primaryOnly = Buffer.from(uniform); primaryOnly.writeFloatLE(0, 83 * 4);
    assert.deepEqual(await load(`frame${f}-primary-only-uniform.bin`), primaryOnly);
    const wrongUniform = Buffer.from(uniform);
    for (const word of [83, 87, 88, 98, 99]) wrongUniform.writeFloatLE(0, word * 4);
    assert.deepEqual(await load(`frame${f}-wrong-uniform.bin`), wrongUniform);
    const correct = await load(`frame${f}-dense-color.bin`), wrong = await load(`frame${f}-wrong-color.bin`);
    assert.equal(wrong.length, correct.length); let witnesses = 0;
    for (let p = 0; p < N; p++) for (let c = 0; c < 3; c++) {
      const a = decodeHalf(correct.readUInt16LE(p * 8 + c * 2)), b = decodeHalf(wrong.readUInt16LE(p * 8 + c * 2));
      assert.ok(Number.isFinite(a) && Number.isFinite(b)); witnesses += Math.abs(a - b) > .001;
    }
    assert.equal(witnesses, record.lightingWitnesses); // Count RGB components, not unique pixels.
    if (f === 64) assert.ok(witnesses > 0); else assert.equal(witnesses, 0);
  }
  // The independent primary control's uniform is retained above; its depth
  // equality was checked by the GPU tool, but no separate control-depth raw is archived.
});

test('entry-v0 historical: all 144 timestamp intervals reproduce report values with four warmups, without speed admission', async () => {
  const r = await report;
  for (const record of r.records) {
    assert.deepEqual(record.cohorts.map(c => c.label), ['sparse-before', 'dense', 'sparse-after']);
    for (const cohort of record.cohorts) {
      const raw = await load(`frame${record.frame}-${cohort.label}-times.bin`);
      assert.equal(raw.length, 192); assert.equal(cohort.warmups, 4);
      const values = []; let previousEnd = 0n;
      for (let i = 0; i < 12; i++) {
        const start = raw.readBigUInt64LE(i * 16), end = raw.readBigUInt64LE(i * 16 + 8);
        assert.ok(start >= previousEnd && end > start && end - start < 120000000000n);
        values.push(Number(end - start) / 1e6); previousEnd = end;
      }
      assert.deepEqual(values, cohort.milliseconds); assert.equal(values.slice(4).length, 8);
    }
  }
  assert.equal(r.performanceAccepted, false);
});

test('entry-v0 historical: current tool/helper text and generated background stages preserve canonical shading exactly', async () => {
  const r = await report;
  assert.equal(sourceText(await load('tool-source.mjs.txt')), sourceText(await readFile(new URL('../tools/dof-hidden-character-gpu.mjs', import.meta.url))));
  for (const name of Object.keys(r.pins).filter(n => /^(?:motion-host-)?source-/.test(n))) {
    const path = name.replace(/^(?:motion-host-)?source-/, '').replace(/\.txt$/, '').replaceAll('__', '/');
    assert.equal(sourceText(await load(name)), sourceText(await readFile(new URL('../' + path, import.meta.url))), path);
  }
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false, cloudTransport: false, lineLighting: true };
  const base = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
  const bg = createApertureTransportGraph({ h: withCharacterBackgroundPrimary(h), params, features: { reflections: true, glossy: true } });
  assert.equal((await load('control-primary.wgsl')).toString(), base.centerPrimary);
  assert.equal((await load('background-primary.wgsl')).toString(), bg.primary);
  assert.equal((await load('background-center.wgsl')).toString(), bg.centerPrimary);
  for (const [i, role] of bg.roles.entries()) {
    assert.deepEqual(role.graph.files, base.roles[i].graph.files);
    for (const [name, code] of Object.entries(role.graph.files))
      assert.equal((await load(`background-${role.id}-${name}.wgsl`)).toString(), code);
  }
});

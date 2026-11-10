import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRegionalReferenceCapture } from '../tools/helpers/regional-reference-capture.mjs';
import { summarizeRegionalReflection } from '../tools/helpers/regional-reflection-witnesses.mjs';
import vm from 'node:vm';

const sha = b => createHash('sha256').update(b).digest('hex');
const archive = await readFile(new URL('../docs/evidence/regional-selected-reference-20261110/qualification.zip', import.meta.url));
assert.equal(sha(archive), '9c4a5004c5cc6a7e3b7e15ca09ca542d3a9714197bd9e5a4270289312a7f3c3c');
const zip = unzipSync(archive), index = JSON.parse(Buffer.from(zip['index.json']));
const get = name => {
  const pin = index.entries[name]; assert.ok(pin, name);
  const b = Buffer.from(zip['blobs/' + pin.sha256]);
  assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); return b;
};
const report = JSON.parse(get('probe/report.json'));
const reference = await loadRegionalReferenceCapture(new URL('../docs/evidence/regional-reflection-frame-20261110/qualification.zip', import.meta.url));

test('selected source GPU capture is terminal and matches 42 authenticated full-reference buffers', () => {
  const owner = JSON.parse(get('owner.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.equal(report.records.length, 6);
  assert.deepEqual(report.reference, reference.receipt);
  assert.deepEqual(JSON.parse(get('probe/source-root.json')), {
    revision: 'f126b378269d5710c571cf94d0cfb5f353c4f0d5', trackedDirty: false, explicit: true,
  });
  for (const [name, pin] of Object.entries(report.pins)) {
    const b = get('probe/' + name); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256);
  }
  for (const name of ['frame.bin', 'params.json', ...[1, 6, 7, 12, 16, 17, 18].map(b => `scene-${b}.bin`)]) {
    assert.deepEqual(get('probe/' + name), reference.get(name));
  }
  for (const terrain of ['resident', 'relief-only']) for (let sample = 0; sample < 3; sample++) {
    for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
      assert.deepEqual(get(`probe/${terrain}-regional-v1-${sample}-${binding}.bin`), reference.get(`${terrain}-full-0-${binding}.bin`));
    }
    const ticks = get(`probe/${terrain}-regional-v1-${sample}-ticks.bin`);
    const row = report.records.find(r => r.terrain === terrain && r.sample === sample);
    assert.equal(row.name, 'regional-v1');
    assert.equal(row.gpuMs, Number(ticks.readBigUInt64LE(8) - ticks.readBigUInt64LE(0)) / 1e6);
  }
  assert.ok(report.compiles.every(c => c.label.startsWith('regional-v1-')));
  const context = { window: {} };
  vm.runInNewContext(get('probe/source-shaders__webgpu__ray-pass-manifest.js').toString(), context);
  vm.runInNewContext(get('probe/source-rhi__webgpu-pro-pipelines.js').toString(), context);
  assert.deepEqual(JSON.parse(get('probe/contracts.json')),
    JSON.parse(JSON.stringify(context.window.EngineWebGPUProPipelines.getProResourceContracts())));
});

test('selected real fine reflections and stage omission controls survive source selection', () => {
  const fb = get('probe/frame.bin'), rb = get('probe/scene-18.bin');
  const frame = new Float32Array(fb.buffer, fb.byteOffset, fb.length / 4);
  const relief = new Float32Array(rb.buffer, rb.byteOffset, rb.length / 4);
  for (const terrain of ['resident', 'relief-only']) {
    const base = `probe/${terrain}-regional-v1`;
    const witness = summarizeRegionalReflection({ frame, relief,
      manifest: JSON.parse(get('probe/regional-v1-specular-manifest.json')),
      scratch: get(base + '-scratch.bin'), primaryHit: get(base + '-0-0.bin'),
      primaryColor: get(base + '-0-1.bin'), primaryMaterial: get(base + '-0-2.bin') });
    assert.equal(witness.active, 3342); assert.equal(witness.fineSupportHits, terrain === 'resident' ? 914 : 933);
    const on = get(base + '-0-9.bin');
    for (const control of ['off', ...['Expand', 'Lighting', 'SolarLighting', 'Compose'].map(s => 'omit-specular' + s)]) {
      const other = get(`probe/${terrain}-${control}.bin`); let changed = 0;
      for (let i = 0; i < 256 * 192; i++) for (let c = 0; c < 3; c++) {
        if (on.readUInt16LE(i * 8 + c * 2) !== other.readUInt16LE(i * 8 + c * 2)) changed++;
      }
      assert.ok(changed > 100, control);
    }
  }
});

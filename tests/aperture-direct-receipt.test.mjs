// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { packApertureVisibilityFrame } from '../engine/render/aperture-visibility-frame.mjs';

const root = new URL('../docs/evidence/aperture-direct-20261107/', import.meta.url);
const read = file => readFile(new URL(file, root));
const report = JSON.parse(await read('gpu/report.json'));
const index = JSON.parse(await read('index.json'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('entry-v0 historical: 196 retained optical Direct files and six current source snapshots authenticate', async () => {
  assert.equal(index.files.length, 196); assert.equal(index.sources.length, 6);
  assert.equal(new Set(index.files.map(p => p.file)).size, 196);
  for (const pin of index.files) {
    assert.doesNotMatch(pin.file, /(?:^|\/)\.\.(?:\/|$)/);
    const data = await read(pin.file); assert.equal(data.length, pin.bytes); assert.equal(sha(data), pin.sha256);
  }
  for (const pin of index.sources) {
    const source = (await readFile(new URL('../' + pin.path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    assert.equal(source, (await read(pin.file)).toString()); assert.equal(sha(source), pin.sha256);
  }
});

test('entry-v0 historical: actual shader inputs and15 Naga exports use the same shared five-stage specialization', async () => {
  const host = await loadRayTransport('direct'), builder = host.window.EngineDirectTransportBuilder;
  const ordinary = host.manifest.buildDirectTransportWGSL(host.ray, report.params);
  const optical = builder.createApertureDirectTransport(ordinary);
  for (const [name, code] of Object.entries(ordinary.files)) {
    assert.equal((await read('gpu/ordinary-' + name)).toString(), code);
    assert.equal((await read('gpu/sampled-' + name)).toString(), optical.files[name]);
    const reference = (await read('gpu/reference-' + name)).toString();
    for (const functionName of ['shadeLocalInternal', 'shadeSolarInternal', 'shadeSolarVisibility'])
      if (code.includes(`fn ${functionName}(`)) assert.equal(builder.functionRange(reference, functionName).text,
        builder.functionRange(code, functionName).text);
  }
  const catalog = JSON.parse(await read('native/manifest.json')), graphs = new Map();
  assert.equal(catalog.records.length, 15); assert.equal(catalog.validations.length, 15);
  assert.equal(catalog.nagaValidated, true); assert.equal(catalog.gpuExecuted, false); assert.equal(catalog.runtimeActivated, false);
  for (const [i, record] of catalog.records.entries()) {
    if (!graphs.has(record.profile)) graphs.set(record.profile, builder.createApertureDirectTransport(
      host.manifest.buildDirectTransportWGSL(host.ray, record.params)));
    const source = (await read('native/' + record.file)).toString();
    assert.equal(source, graphs.get(record.profile).files[record.file.split('/')[1]]);
    const receipt = catalog.validations[i]; assert.equal(receipt.sha256, sha(source));
    assert.equal(receipt.file, record.file); assert.equal(receipt.exitCode, 0); assert.equal(receipt.stderr, '');
    assert.match(receipt.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('entry-v0 historical: CPU camera directions, immutable frame shifts and authored light positions are retained exactly', async () => {
  const base = await read('gpu/lighting-uniform.bin');
  const prior = JSON.parse(await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/report.json', import.meta.url)));
  const cameraOffset = prior.fieldOffsets.camPosFov;
  const config = { width: 13, height: 9, apertureDiameter: .5, focusDistance: 4, fovScale: Math.tan(Math.PI / 6) };
  for (const c of report.records) {
    const label = `${c.material}-${c.name}`, packet = await read(`gpu/${label}-sample.bin`);
    assert.deepEqual(packet, Buffer.from(packApertureVisibilityFrame({ lens: c.lens, enabled: c.enabled })));
    assert.deepEqual(await read(`gpu/${label}-sampled-uniform.bin`), base);
    if (c.maximumReferenceError === null) continue;
    const frame = await read(`gpu/${label}-reference-uniform.bin`), expectedFrame = Buffer.from(base);
    c.lens.forEach((v, i) => expectedFrame.writeFloatLE(v * .25, cameraOffset + i * 4));
    assert.deepEqual(frame, expectedFrame, 'Reference changes only the camera origin, never an authored light');
    const rays = await read(`gpu/${label}-cpu-rays.bin`);
    for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
      const ray = cameraRay(x, y, c.lens, config);
      ray.direction.forEach((v, i) => assert.equal(rays.readFloatLE((y * 13 + x) * 16 + i * 4), Math.fround(v)));
    }
  }
});

test('entry-v0 historical: raw HDR/scratch reproduce active117/partial69/Off0 and exact central/CPU-reference controls', async () => {
  assert.equal(report.records.length, 12); let revealWitnesses = 0;
  const pinhole = await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/canonical-hit2.bin', import.meta.url));
  for (const c of report.records) {
    const label = `${c.material}-${c.name}`, hdr = await read(`gpu/${label}-sampled-hdr.bin`);
    const scratch = await read(`gpu/${label}-sampled-records.bin`); let written = 0;
    for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) {
      const local = x - 3, inside = local >= 0 && local < 13 && y < 9;
      const selected = inside && c.enabled && (c.mask[Math.floor(y / 8) * 2 + Math.floor(local / 8)] & 1);
      const p = (y * 20 + x) * 8;
      for (let channel = 0; channel < 4; channel++) {
        const word = hdr.readUInt16LE(p + channel * 2);
        if (!selected) assert.equal(word, 0x7e11);
        else { assert.ok(Number.isFinite(decodeHalf(word))); if (channel === 3) assert.equal(word, 0x3c00); }
      }
      if (inside) for (let component = 0; component < 4; component++) {
        const byte = (y * 13 + local) * 16 + component * 4;
        if (selected) assert.ok(Number.isFinite(scratch.readFloatLE(byte)));
        else assert.equal(scratch.readUInt32LE(byte), 0x7fc0a111);
      }
      if (selected) written++;
    }
    assert.equal(written, c.name === 'partial' ? 69 : ['disabled', 'zero'].includes(c.name) ? 0 : 117);
    if (c.name === 'central') assert.deepEqual(hdr, await read(`gpu/${label}-ordinary-hdr.bin`));
    if (c.maximumReferenceError !== null) {
      const reference = await read(`gpu/${label}-reference-hdr.bin`); let maximum = 0;
      for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) for (let channel = 0; channel < 3; channel++) {
        const byte = (y * 20 + x + 3) * 8 + channel * 2;
        const a = decodeHalf(hdr.readUInt16LE(byte)), b = decodeHalf(reference.readUInt16LE(byte));
        const difference = Math.abs(a - b); maximum = Math.max(maximum, difference);
        assert.ok(difference <= .002 + .002 * Math.abs(b));
      }
      assert.equal(maximum, c.maximumReferenceError); assert.equal(maximum, 0);
    }
    if (c.name === 'right') {
      const hits = await read(`gpu/${label}-hit2.bin`); let revealed = 0;
      for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
        const p = (y * 20 + x + 3) * 8;
        if (decodeHalf(pinhole.readUInt16LE(p + 6)) !== 0 || decodeHalf(hits.readUInt16LE(p + 6)) !== 1) continue;
        assert.ok([0, 1, 2].some(ch => decodeHalf(hdr.readUInt16LE(p + ch * 2)) > .01)); revealed++;
      }
      assert.equal(revealed, 4); revealWitnesses += revealed;
    }
  }
  assert.equal(revealWitnesses, 8); assert.equal(report.revealWitnesses, 8);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[flag], false);
});

test('entry-v0 historical: wrong pinhole shading is rejected in41 pixels under the SAME reference tolerance', async () => {
  const wrong = await read('gpu/headlamp-right-pinhole-control-hdr.bin');
  const reference = await read('gpu/headlamp-right-reference-hdr.bin'); let rejected = 0;
  for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
    let fail = false;
    for (let channel = 0; channel < 3; channel++) {
      const byte = (y * 20 + x + 3) * 8 + channel * 2;
      const a = decodeHalf(wrong.readUInt16LE(byte)), b = decodeHalf(reference.readUInt16LE(byte));
      if (Math.abs(a - b) > .002 + .002 * Math.abs(b)) fail = true;
    }
    if (fail) rejected++;
  }
  assert.equal(rejected, 41);
  assert.equal(report.records.find(c => c.material === 'headlamp' && c.name === 'right').pinholeControlRejectedPixels, rejected);
});

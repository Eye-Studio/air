import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { validateSpecularCharacterShadowCapture } from '../tools/specular-character-shadow-evidence.mjs';
import { loadCharacterVisibilityPose } from '../tools/helpers/character-visibility-reference.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSpecularCharacterShadowInputs } from '../tools/helpers/specular-character-shadow-input.mjs';

const base = new URL('../docs/evidence/specular-character-shadow-20261111/', import.meta.url);
const sha = data => createHash('sha256').update(data).digest('hex');
const compressed = readFileSync(new URL('capture.json.gz', base));
assert.equal(sha(compressed), 'c69f0ab9b365001796b679753a403585f10ea11bbb9418840a009466aa742b6b');
const manifest = JSON.parse(readFileSync(new URL('manifest.json', base)));
assert.equal(manifest.sha256, sha(compressed)); assert.equal(manifest.bytes, compressed.length);
const archive = JSON.parse(gunzipSync(compressed, { maxOutputLength: 64 * 1024 * 1024 }));
const blob = ref => {
  const data = Buffer.from(archive.blobs[ref.sha256], 'base64');
  assert.equal(data.length, ref.bytes); assert.equal(sha(data), ref.sha256); return data;
};
const file = name => blob(archive.files[name]);
const read = name => file('probe/' + name), json = name => JSON.parse(read(name));
const input = () => ({ result: json('result.json'), input: json('input.json'), seed: read('seed-records.bin'), read });

test('actual full-character GPU capture proves positive queries, consumed shadows and animated output', () => {
  const owner = JSON.parse(file('owner.json'));
  assert.equal(owner.pid, 24476); assert.equal(owner.passed, true); assert.equal(owner.code, 0);
  assert.equal(owner.deadlineExpired, false); assert.equal(owner.elapsedMs, 6155.8403);
  const result = validateSpecularCharacterShadowCapture(input());
  assert.equal(result.correctnessAccepted, true); assert.equal(result.promotionAccepted, false);
  assert.equal(result.states.length, 23); assert.equal(result.animatedReceivers, 57);
  assert.deepEqual(result.changes, [{ caseIndex: 0, changed: 527 }, { caseIndex: 3, changed: 984 }, { caseIndex: 9, changed: 737 }]);
  assert.equal(result.states[0].blocked, 866); assert.equal(result.states[3].blocked, 6196);
});

test('captured file pins, renderer sources and archived runner snapshots remain content-authenticated', () => {
  const pins = json('manifest.json').pins;
  for (const [name, ref] of Object.entries(pins)) assert.deepEqual(archive.files['probe/' + name], ref);
  for (const refs of [archive.files, archive.rendererSources, archive.runnerSources]) for (const ref of Object.values(refs)) blob(ref);
  const provenance = json('source-provenance.json');
  for (const [path, ref] of Object.entries(provenance.files)) assert.deepEqual(archive.rendererSources[path], ref);
  const source = name => read(name + '.wgsl').toString();
  assert.match(source('query'), /specularShadowFlags\[recordIndex \* 45u \+ gid.z\]/);
  assert.match(source('candidate'), /specularShadowFlags\[specularCachedRecord \* 45u/);
  for (const name of ['query', 'candidate']) assert.doesNotMatch(source(name), /\bwaterSurface\b/);
});

test('recorded packets regenerate from the real importer, animation, skinning and full shared BVH', async () => {
  for (const saved of json('input.json').poses) {
    const asset = readFileSync(new URL('../' + saved.sourceAsset.path, import.meta.url));
    assert.equal(asset.length, saved.sourceAsset.bytes); assert.equal(sha(asset), saved.sourceAsset.sha256);
    const pose = await loadCharacterVisibilityPose(saved.seconds);
    const data = Buffer.from(pose.packet.data.buffer, pose.packet.data.byteOffset, pose.packet.data.byteLength);
    assert.equal(pose.triangleCount, 94800); assert.equal(data.length, saved.packetBytes);
    assert.equal(sha(data), saved.packetHash);
  }
});

test('bounded current input packer still reproduces the captured receiver and light bytes exactly', async () => {
  const h = await loadRayTransport('specular'), saved = json('input.json');
  const manifest = h.manifest.buildSpecularTransportWGSL(h.ray, saved.params).manifest;
  const packed = createSpecularCharacterShadowInputs({ manifest, width: 32, height: 32, bounds: saved.poses[0].bounds });
  const bytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  assert.ok(bytes(packed.records).equals(read('seed-records.bin')));
  assert.ok(bytes(packed.lineLights).equals(read('line-lights.bin')));
});

test('receiver PNGs represent the actual readback radiance, not substituted shadow images', () => {
  const { metadata } = json('input.json');
  for (const state of json('result.json').states) {
    const png = PNG.sync.read(read(state.name + '-candidate.png')), raw = read(state.name + '-candidate.bin');
    assert.equal(png.width, metadata.width); assert.equal(png.height, metadata.height);
    for (let pixel = 0; pixel < png.width * png.height; pixel++) {
      for (let c = 0; c < 3; c++) assert.equal(png.data[pixel * 4 + c],
        Math.round((1 - Math.exp(-raw.readFloatLE(pixel * 384 + 368 + c * 4) * .06)) * 255));
      assert.equal(png.data[pixel * 4 + 3], 255);
    }
  }
});

test('independent acceptance rejects absent blockers, stale poses, altered uniforms and unconsumed flags', () => {
  for (const mutate of [
    x => { x.result.limits.storageBuffers = 9; }, x => { x.result.resources.destroyed--; },
    x => { x.input.poses[1].packetHash = x.input.poses[0].packetHash; },
    x => { x.result.states[0].blocked = 0; }, x => { x.result.states[10].changedReceiverPixels = 0; },
    x => { x.result.states.pop(); }, x => { x.input.contract.excludedSceneBindings = []; },
    x => { const real = x.read; x.read = name => name.endsWith('-flags.bin') ? Buffer.alloc(real(name).length) : real(name); },
    x => { const real = x.read; x.read = name => {
      const data = Buffer.from(real(name)); if (name.endsWith('-uniforms.bin')) data.writeFloatLE(0, 98 * 4); return data;
    }; },
  ]) { const value = input(); mutate(value); assert.throws(() => validateSpecularCharacterShadowCapture(value)); }
});

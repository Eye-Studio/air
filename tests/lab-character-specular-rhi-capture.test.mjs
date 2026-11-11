import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { validateLabCharacterSpecularRhi } from '../tools/lab-character-specular-rhi-evidence.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const pins = { 'initial-rejected': 'a80a74b97f8464a5c4df255ee82ec5f046fc54915a7a851fe7c1cd207ffc7fb7',
  repaired: 'd7ace4eceed3b91f3007e25b2c990050d45fde8661c937d53638a1fd305f0c8f',
  'receiver-loop': '85f422021c4c18a2db842a6b3170911fee020a4e540cf86278cfc4c194d18c52' };
const cache = new Map();
function capture(name) {
  if (cache.has(name)) return cache.get(name);
  const base = new URL('../docs/evidence/lab-character-specular-rhi-20261111/' + name + '/', import.meta.url);
  const compressed = readFileSync(new URL('capture.json.gz', base)), manifest = JSON.parse(readFileSync(new URL('manifest.json', base)));
  assert.equal(sha(compressed), pins[name]); assert.equal(manifest.sha256, pins[name]); assert.equal(compressed.length, manifest.bytes);
  const archive = JSON.parse(gunzipSync(compressed, { maxOutputLength: 128 * 1024 * 1024 }));
  const blob = ref => { const data = Buffer.from(archive.blobs[ref.sha256], 'base64');
    assert.equal(sha(data), ref.sha256); assert.equal(data.length, ref.bytes); return data; };
  const file = path => blob(archive.files[path]), read = path => file('probe/' + path), json = path => JSON.parse(read(path));
  const value = { archive, blob, file, read, json, base }; cache.set(name, value); return value;
}
const input = c => ({ report: c.json('report.json'), cleanup: c.json('cleanup.json'), metadata: c.json('input-metadata.json'), read: c.read });

test('initial full-RHI attempt preserves last-tile witness rejection and four leaked fallbacks', () => {
  const c = capture('initial-rejected'), owner = JSON.parse(c.file('owner.json'));
  assert.equal(owner.pid, 10392); assert.equal(owner.passed, false); assert.equal(owner.code, 1);
  assert.equal(owner.elapsedMs, 15227.4126); assert.equal(owner.deadlineExpired, false);
  const cleanup = c.json('cleanup.json'); assert.equal(cleanup.budget.liveBytes, 32);
  assert.equal(cleanup.budget.created - cleanup.budget.destroyed, 4);
  assert.ok(cleanup.budget.live.every(row => row.kind === 'texture' && row.bytes === 8));
  assert.match(c.json('final.json').failure, /Full-RHI analytic line character occlusion/);
  assert.deepEqual(c.json('final.json').errors, []);
});

test('complete batched and receiver-loop captures preserve full images without waiving cost failures', () => {
  for (const [name, pid, elapsedMs] of [['repaired', 21492, 30706.466399999998], ['receiver-loop', 12800, 27950.5767]]) {
    const c = capture(name), owner = JSON.parse(c.file('owner.json'));
    assert.equal(owner.pid, pid); assert.equal(owner.passed, true); assert.equal(owner.elapsedMs, elapsedMs);
    assert.equal(owner.deadlineExpired, false); assert.equal(owner.code, 0);
    const result = validateLabCharacterSpecularRhi(input(c));
    assert.deepEqual(result, JSON.parse(readFileSync(new URL('comparison.json', c.base))));
    assert.equal(result.imagesExact, true); assert.equal(result.resourcesReleased, true);
    assert.equal(result.performanceAccepted, false); assert.equal(result.promotionAccepted, false);
    assert.equal(result.positiveFlags, 671); assert.equal(result.states.length, 8);
    for (const cohort of c.json('report.json').cohorts) for (const state of cohort.states)
      assert.ok(PNG.sync.read(c.read(state.image + '.png')).data.equals(c.read(state.image + '.rgba')));
    for (const ref of Object.values(c.archive.sources)) c.blob(ref);
  }
  const fast = validateLabCharacterSpecularRhi(input(capture('receiver-loop')));
  assert.ok(fast.states.every(state => state.medianRatio > 1.05 && state.medianRatio < 1.09));
  const old = validateLabCharacterSpecularRhi(input(capture('repaired')));
  assert.ok(old.states.every(state => state.medianRatio > 1.5));
});

test('fallback ownership change preserves original canonical pixels and exact source snapshots', () => {
  const before = capture('initial-rejected'), after = capture('repaired');
  for (let state = 0; state < 8; state++) assert.ok(before.read(`cohort0-state${state}.rgba`).equals(after.read(`cohort0-state${state}.rgba`)));
  const oldSource = before.blob(before.archive.sources['rhi/character-pass.js']).toString();
  const newSource = after.blob(after.archive.sources['rhi/character-pass.js']).toString();
  assert.match(oldSource, /const dummyScene = device.createTexture/);
  assert.match(newSource, /fallbackSceneTexture\?\.destroy\(\)/);
  assert.match(newSource, /fallbackFocusTexture\?\.destroy\(\)/);
});

test('independent full-RHI acceptance rejects wrong uniforms, stale frames, fake witnesses and lifetime leaks', () => {
  const c = capture('receiver-loop');
  for (const change of [x => { x.report.device.physicalRequests = 2; }, x => { x.report.cohorts[0].states[0].gpu.pop(); },
    x => { x.cleanup.budget.liveBytes = 32; }, x => { x.report.witness.oneTile.positiveFlags = 0; },
    x => { x.report.cohorts[1].states[0].uniforms.words[98] = 0; },
    x => { x.report.cohorts[1].states[0].cpu[0].counters.textures = 1; },
    x => { x.report.specularQueryContract.queryScheduling = 'old'; },
    x => { const actual = x.read; x.read = path => path === 'candidate-one-tile-flags.bin' ? Buffer.alloc(actual(path).length) : actual(path); },
  ]) { const value = input(c); change(value); assert.throws(() => validateLabCharacterSpecularRhi(value)); }
});

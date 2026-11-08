import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { snapshotOpticalSceneSupport as current } from '../engine/render/optical-scene-support.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

const root = new URL('../docs/evidence/optical-lab-motion-qualified-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const pin = index.sources['engine/render/optical-scene-support.mjs'];
assert.equal(pin.sha256, 'cd9c08239ea989385ab764a42164008d33ff43da1c7933830b93edb96e2637ed');
const url = new URL(pin.file, root); assert.ok(url.href.startsWith(new URL('../', root).href));
const bytes = await readFile(url);
assert.equal(bytes.length, pin.bytes); assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
const historical = bytes.toString(), anchor = "from '../character/previous-geometry.mjs'";
assert.equal(historical.split(anchor).length, 2);
assert.equal([...historical.matchAll(/^import\s/gm)].length, 1);
const rewritten = historical.replace(anchor, `from '${new URL('../engine/character/previous-geometry.mjs', import.meta.url).href}'`);
const { snapshotOpticalSceneSupport: previous } = await import('data:text/javascript;base64,' + Buffer.from(rewritten).toString('base64'));

let state = 0x217;
const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const value = () => random() * 20 - 10;
const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function fixture(vertices = 3, varied = false) {
  const positions = Float32Array.from({ length: vertices * 3 }, value), model = identity();
  if (varied) {
    const angle = random() * Math.PI * 2;
    model[0] = Math.cos(angle); model[1] = Math.sin(angle); model[4] = -Math.sin(angle); model[5] = Math.cos(angle);
    model[12] = value() * 1e4; model[13] = value(); model[14] = value();
  }
  const indices = Uint32Array.from({ length: 3 * Math.max(1, vertices - 2) }, () => Math.floor(random() * vertices));
  const packet = createCharacterPreviousGeometry({ indices, vertexCount: vertices });
  packet.update({ positions: positions.slice(), poseGeneration: 2 });
  return { scene: { sphereCount: 2, centers: new Float32Array([3, 2, 1, -2, 4, 6]), prevCenters: new Float32Array([2, 2, 1, -2, 3, 6]),
    radii: new Float32Array([.3, .7]), emissions: new Float32Array([0, 1]), boxCount: 1,
    boxCenters: new Float32Array([1, 2, 3]), boxAxes: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), boxHalves: new Float32Array([2, 1, 3]),
    lineLightCount: 1, lineLightP0: new Float32Array([-1, 5, 1]), lineLightP1: new Float32Array([2, 5, 1]), lineLightMeta: new Float32Array([.025, 3]) },
    pose: { currentPositions: positions, currentModelMatrix: model, previousGeometry: packet },
    cameraPosition: [0, 0, 0], headlamp: { position: [0, 1, 1], radius: .05, intensity: 1 } };
}
function outcome(fn, input) {
  try { return { accepted: true, value: fn(input) }; }
  catch (error) { return { accepted: false, errorType: error.constructor.name }; }
}
function compare(input, label) {
  const expected = outcome(previous, input), actual = outcome(current, input);
  assert.deepEqual(actual, expected, label); return actual;
}

test('historical oracle is SHA-authenticated and only its ABI import is redirected', () => {
  assert.equal(bytes.length, 9520);
  assert.equal(rewritten.replace(`from '${new URL('../engine/character/previous-geometry.mjs', import.meta.url).href}'`, anchor), historical);
  assert.equal(typeof previous, 'function');
});

test('complete support output matches historical source for deterministic randomized posed meshes', () => {
  for (let i = 0; i < 180; i++) {
    const f = fixture(3 + Math.floor(random() * 22), true);
    f.cameraPosition = [value(), value(), value()];
    if (i % 3 === 0) {
      const p = new Float32Array(f.pose.currentPositions.length), m = f.pose.currentModelMatrix, a = f.pose.currentPositions;
      for (let v = 0; v < a.length; v += 3) for (let c = 0; c < 3; c++) p[v + c] = m[12 + c] + m[c] * a[v] + m[4 + c] * a[v + 1] + m[8 + c] * a[v + 2];
      f.pose.previousGeometry.update({ positions: p, poseGeneration: 2 });
    }
    if (i % 5 === 0) f.scene.boxAxes[3] = 4e-7;
    assert.equal(compare(f, `random fixture ${i}`).accepted, true);
  }
});

test('translations, translation-first cancellation, signed zero and extreme finite F32 agree exactly', () => {
  const cases = [];
  const cancellation = fixture(); cancellation.pose.currentPositions.fill(1);
  const m = cancellation.pose.currentModelMatrix; m[12] = 1e20; m[0] = -1e20; m[4] = 3; m[8] = 2; cases.push(cancellation);
  const zero = fixture(); zero.pose.currentPositions.fill(-0);
  zero.pose.previousGeometry.update({ positions: new Float32Array(9).fill(-0), poseGeneration: 2 }); cases.push(zero);
  const tiny = fixture(); tiny.pose.currentPositions.fill(Math.fround(2 ** -149)); cases.push(tiny);
  const translated = fixture(); translated.pose.currentModelMatrix.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1e9, -1e9, 1e9, 1]); cases.push(translated);
  for (const [i, f] of cases.entries()) assert.equal(compare(f, `special ${i}`).accepted, true);
  assert.equal(current(cancellation).character.current.min[0], 5);
});

test('nonfinite poses, headers, topology hash/index and raw mutable packet changes retain rejection', () => {
  const mutations = [f => { f.pose.currentPositions[1] = NaN; }, f => { f.pose.currentPositions[3] = Infinity; },
    f => { f.pose.currentModelMatrix[12] = NaN; }, f => { f.pose.currentModelMatrix[3] = 1; },
    f => { f.pose.currentPositions[0] = 3e38; f.pose.currentModelMatrix[0] = 3e38; },
    ...[0, 1, 2, 3, 4, 5, 6, 8, 9, 15].map(word => f => { f.pose.previousGeometry.data[word] ^= 1; }),
    f => { f.pose.previousGeometry.data[16] = 0x7fc00001; }, f => { f.pose.previousGeometry.data[17] = 0x7f800000; },
    f => { f.pose.previousGeometry.data[25] = 3; },
    f => { f.pose.previousGeometry = { ...f.pose.previousGeometry, data: f.pose.previousGeometry.data.subarray(1) }; },
    f => { f.pose.currentPositions = f.pose.currentPositions.subarray(1); },
    f => { f.scene.radii[0] = -1; }, f => { f.scene.boxAxes[0] = 0; }];
  for (const [i, mutate] of mutations.entries()) {
    const f = fixture(); mutate(f); assert.equal(compare(f, `invalid ${i}`).accepted, false);
  }
  const f = fixture(); compare(f, 'before mutation'); f.pose.previousGeometry.data[8] ^= 1;
  assert.equal(compare(f, 'same packet identity after mutation').accepted, false);
});

test('actual shared arrays remain rejected for current, previous and scene data', () => {
  if (typeof SharedArrayBuffer !== 'function') return;
  for (const field of ['current', 'matrix', 'previous', 'scene']) {
    const f = fixture();
    if (field === 'current') f.pose.currentPositions = new Float32Array(new SharedArrayBuffer(36));
    if (field === 'matrix') f.pose.currentModelMatrix = new Float32Array(new SharedArrayBuffer(64));
    if (field === 'previous') {
      const data = new Uint32Array(new SharedArrayBuffer(f.pose.previousGeometry.data.byteLength)); data.set(f.pose.previousGeometry.data);
      f.pose.previousGeometry = { ...f.pose.previousGeometry, data };
    }
    if (field === 'scene') f.scene.centers = new Float32Array(new SharedArrayBuffer(24));
    assert.equal(compare(f, field).accepted, false);
  }
});

test('accepted and rejected calls do not mutate caller storage or reuse returned mutable geometry', () => {
  const f = fixture(), data = f.pose.previousGeometry.data.slice(), positions = f.pose.currentPositions.slice(), model = f.pose.currentModelMatrix.slice();
  const a = compare(f, 'first').value, b = compare(f, 'second').value;
  assert.notEqual(a, b); assert.notEqual(a.character.current.min, b.character.current.min);
  assert.deepEqual(f.pose.previousGeometry.data, data); assert.deepEqual(f.pose.currentPositions, positions); assert.deepEqual(f.pose.currentModelMatrix, model);
  f.pose.previousGeometry.data[9] = 1; const bad = f.pose.previousGeometry.data.slice(); compare(f, 'invalid unchanged');
  assert.deepEqual(f.pose.previousGeometry.data, bad);
});

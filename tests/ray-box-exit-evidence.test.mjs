import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreDefaultOrbitalSceneWrapper } from './helpers/box-source-revision.mjs';
import {restorePreRegionalLoader} from './helpers/regional-manifest-revision.mjs';

const archive = await createOpticalEvidenceReader(new URL('../docs/evidence/ray-box-exit-normal-20261108/', import.meta.url));
const load = name => archive.readArtifact(name);
const report = JSON.parse(await load('report.json'));
const sha = b => createHash('sha256').update(b).digest('hex');
const text = b => b.toString().replaceAll('\r\n', '\n');
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const near = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);

test('archived exit-v1 full Lab transport keeps all six prior HDR controls exact without whole-frame acceptance', async () => {
  const current = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-transport-box-exit-20261108/', import.meta.url));
  const previous = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-transport-aov-20261108/', import.meta.url));
  for (const name of Object.keys(current.index.artifacts)) await current.readArtifact(name);
  const r = JSON.parse(await current.readArtifact('report.json')), old = JSON.parse(await previous.readArtifact('report.json'));
  assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []); assert.deepEqual(r.records, old.records);
  assert.equal(r.hostAfter.resources, 0); assert.equal(r.transportAfter.recordBytes, 0);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(r[flag], false);
  for (const path of ['shaders/webgpu/ray-scene.js', 'tests/helpers/ray-transport.mjs'])
    assert.equal(text(await current.readArtifact('source-' + path.replaceAll('/', '__') + '.txt')),
      path==='shaders/webgpu/ray-scene.js'?restoreDefaultOrbitalSceneWrapper(text(await readFile(new URL('../' + path, import.meta.url)))):
        restorePreRegionalLoader(text(await readFile(new URL('../' + path, import.meta.url)))), path);
  for (const record of r.records) for (const role of record.roles) {
    const name = `${record.cameraCase}-${record.phase}-${role.role}-after.bin`;
    assert.deepEqual(await current.readArtifact(name), await previous.readArtifact(name));
  }
});

test('all archive and report pins authenticate; recorded execution is only a D3D12 kernel qualification', async () => {
  for (const name of Object.keys(archive.index.artifacts)) await load(name);
  for (const [name, pin] of Object.entries(report.pins)) {
    const raw = await load(name); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
  }
  assert.equal(report.executionPassed, true); assert.equal(report.caseCount, 24);
  assert.equal(report.inputStride, 128); assert.equal(report.outputStride, 16);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.messages.filter(m => m.type === 'error'), []);
  assert.ok(Number.isFinite(report.compileMs) && report.compileMs >= 0);
  assert.match(report.adapter.description, /D3D12/);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
  assert.match(report.scope, /not whole-renderer, image or FPS acceptance/);
  for (const path of ['shaders/webgpu/ray-scene.js', 'shaders/webgpu/ray-header.js'])
    assert.equal(text(await load('source-' + path.replaceAll('/', '__') + '.txt')),
      path==='shaders/webgpu/ray-scene.js'?restoreDefaultOrbitalSceneWrapper(text(await readFile(new URL('../' + path, import.meta.url)))):
        text(await readFile(new URL('../' + path, import.meta.url))), path);
  // The archived loader snapshot is authenticated above, not compared with the
  // later loader that added explicit historical-revision selection.
});

test('default exit-v1 definitions exactly match the executed production kernel and data structs', async () => {
  const h = await loadRayTransport('glass'), executed = (await load('ray-box-exit.wgsl')).toString();
  assert.equal(h.sourceRevision.boxRevision, 'exit-v1'); assert.equal(h.sourceRevision.historical, false);
  const structure = (s, name) => {
    const matches = [...s.matchAll(new RegExp(`struct ${name}\\s*\\{[\\s\\S]*?\\};`, 'g'))];
    assert.equal(matches.length, 1); return matches[0][0];
  };
  for (const name of ['BoxPrim', 'Hit']) assert.equal(structure(executed, name), structure(h.source, name));
  for (const name of ['makeHit', 'intersectBox'])
    assert.equal(h.builder.functionRange(executed, name).text, h.builder.functionRange(h.source, name).text);
  assert.equal([...executed.matchAll(/@compute\b/g)].length, 1);
  assert.match(executed, /let hit = intersectBox\(input.origin.xyz, input.direction.xyz, input.box\)/);
  assert.match(executed, /results\[gid.x\] = vec4f\(hit.normal, hit.t\)/);
});

// Intersect all finite box faces, independently of the production slab loop.
function geometry(words) {
  const axes = [4, 8, 12].map(i => { const a = words.slice(i, i + 3); return a.map(v => v / Math.hypot(...a)); });
  const half = [words[3], words[7], words[11]], rd = words.slice(28, 31);
  const origin = words.slice(24, 27).map((v, i) => v - words[i]);
  const faces = [];
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const d = dot(rd, axes[axis]); if (Math.abs(d) < 1e-5) continue;
    const t = (sign * half[axis] - dot(origin, axes[axis])) / d;
    const point = origin.map((v, i) => v + t * rd[i]);
    if (axes.every((a, i) => Math.abs(dot(point, a)) <= half[i] + 1e-7))
      faces.push({ t, axis, entry: d * sign < 0, normal: axes[axis].map(v => sign * v) });
  }
  const first = faces.filter(f => f.entry).sort((a, b) => b.t - a.t || a.axis - b.axis)[0];
  const last = faces.filter(f => !f.entry).sort((a, b) => a.t - b.t || a.axis - b.axis)[0];
  const hit = first?.t > .001 ? first : last;
  return hit?.t > .001 ? [...hit.normal, hit.t] : [0, 0, 0, -1];
}

test('24 uploaded cases independently reconstruct expected geometry and finite GPU normals/distances', async () => {
  const inputs = await load('inputs.bin'), expected = await load('expected.bin'), raw = await load('results.bin');
  const cases = JSON.parse(await load('cases.json'));
  assert.equal(cases.length, 24); assert.equal(inputs.length, 24 * 128);
  assert.equal(expected.length, 24 * 16); assert.equal(raw.length, 24 * 16);
  assert.equal(new Set(cases.map(c => c.name)).size, 24);
  assert.equal(cases.filter(c => /^inside-\d-/.test(c.name)).length, 6);
  assert.equal(cases.filter(c => c.name.startsWith('rotated-')).length, 6);
  for (const name of ['inside-exit-axis-differs-from-entry', 'entry-corner-tie', 'exit-corner-tie',
    'parallel-miss', 'boundary-outward-miss', 'exit-at-threshold-miss']) assert.ok(cases.some(c => c.name === name));
  let maxNormalError = 0, maxDistanceError = 0, hits = 0, misses = 0;
  for (let i = 0; i < 24; i++) {
    const words = Array.from({ length: 32 }, (_, j) => inputs.readFloatLE(i * 128 + j * 4));
    assert.ok(words.every(Number.isFinite)); const independent = geometry(words);
    independent[3] > 0 ? hits++ : misses++;
    for (let c = 0; c < 4; c++) {
      const want = cases[i].expected[c], actual = raw.readFloatLE(i * 16 + c * 4);
      near(want, independent[c]);
      const storedExpected = expected.readFloatLE(i * 16 + c * 4);
      // JSON case labels collapse -0; authenticated binary packets retain it.
      if (want === 0) assert.ok(storedExpected === 0);
      else assert.equal(storedExpected, Math.fround(want));
      assert.ok(Number.isFinite(actual));
      const error = Math.abs(actual - want); assert.ok(error <= 2e-5 + Math.abs(want) * 3e-6, cases[i].name);
      if (c === 3) maxDistanceError = Math.max(maxDistanceError, error); else maxNormalError = Math.max(maxNormalError, error);
      if (independent[3] === -1) assert.equal(actual, independent[c]);
    }
  }
  assert.ok(hits > 0 && misses > 0);
  assert.equal(maxNormalError, report.maxNormalError); assert.equal(maxDistanceError, report.maxDistanceError);
});

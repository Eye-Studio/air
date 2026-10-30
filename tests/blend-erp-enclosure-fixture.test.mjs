import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildActualReliefReplay } from '../tools/candidates/actual-relief-replay.mjs';
import { decodeTransportWorkload, encodeTransportWorkload, extractSpecularTileRays } from '../tools/candidates/transport-workload-binary.mjs';
import { buildBlendERPEnclosureFixture } from '../tools/blend-erp-enclosure-fixture.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const graph = manifest.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
const range = builder.functionRange;
const toWords = values => new Uint32Array(values.buffer, values.byteOffset, values.byteLength / 4);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function input() {
  const scratch = new Uint8Array(4 * 384), view = new DataView(scratch.buffer);
  const offset = (type, name) => graph.manifest.layouts[type].members.find(m => m.name === name).offset;
  const base = offset('SpecularCompactPixel', 'base');
  for (const record of [0, 2, 3]) {
    const at = record * 384;
    view.setFloat32(at + offset('SpecularCompactPixel', 'isSpecular'), 1, true);
    view.setFloat32(at + base + offset('SpecularStageBase', 'applyReflection'), 1, true);
    const origin = at + base + offset('SpecularStageBase', 'reflOrigin');
    const direction = at + base + offset('SpecularStageBase', 'reflDir');
    view.setUint32(origin, 0x80000000, true); view.setUint32(origin + 4, 1, true);
    view.setFloat32(origin + 8, record + .25, true);
    view.setFloat32(direction, record * .01, true); view.setFloat32(direction + 4, -1, true);
    view.setUint32(direction + 8, 0x80000001, true);
  }
  const capture = { metadata: { captureSchema: 1, manifest: graph.manifest }, sections: {
    scratch, tile: new Uint8Array(new Uint32Array([10, 20, 2, 2]).buffer),
    uniforms: new Uint8Array(496), relief: new Uint8Array(64),
    prepare: new TextEncoder().encode(graph.files['specular-prepare.wgsl']),
    expand: new TextEncoder().encode(graph.files['specular-expand.wgsl']) } };
  new Uint32Array(capture.sections.uniforms.buffer).set([0x80000000, 1]);
  const traceInfo = (await buildActualReliefReplay(capture, { traceIndices: [2, 0] })).trace;
  const traceWords = new Uint32Array(2 * 4100 * 4), values = new Float32Array(traceWords.buffer);
  const words = new Uint32Array(8), results = new Float32Array(words.buffer);
  for (let rayIndex = 0; rayIndex < 2; rayIndex++) {
    const branches = rayIndex === 0 ? [3, 1, 3] : [3], base = rayIndex * 4100 * 4;
    const queryCount = branches.length + 1;
    let t = Math.fround(.01), field = 1;
    const times = [];
    for (let i = 0; i < branches.length; i++) { t = Math.fround(t + field); times.push(t); field = Math.fround(field + .1); }
    values.set([Math.fround(.01), t, 1, 1024], base);
    values.set([1, 1.5, 28, 0], base + 4); values[base + 8] = branches[0];
    values.set([4, branches.length, 0, queryCount], base + 12);
    results.set([-1, queryCount, 0, 1234], rayIndex * 4);
    t = Math.fround(.01); field = 1;
    for (let i = 0; i < branches.length; i++) {
      const at = base + (4 + i * 4) * 4, next = Math.fround(field + .1);
      values.set([i, t, times[i], field, next, Math.fround(.05), 1.5, 1.5,
        1.5, 28, 0, branches[i], next, 1.5, 28, 0], at);
      t = times[i]; field = next;
    }
  }
  const traceDump = { workloadSHA256: hash(await encodeTransportWorkload(capture)), words: Array.from(words),
    trace: traceInfo, traceWords: Array.from(traceWords) };
  return { capture, traceDump };
}

test('original branch-3 steps become ordered bit-exact normal/control pairs, using eligible ray and raw committed-t indices', async () => {
  const { capture, traceDump } = await input(), fixture = await buildBlendERPEnclosureFixture(capture, traceDump);
  const extracted = extractSpecularTileRays({ ...capture.sections, manifest: capture.metadata.manifest });
  assert.deepEqual(fixture.counts, { selectedRays: 2, sourceBlendSteps: 3, cases: 6, normal: 3, controls: 3,
    sampleCount: 17, sourceQueries: 6, branchSteps: [0, 1, 0, 3, 0] });
  assert.deepEqual(fixture.labels.map(x => [x.eligibleIndex, x.step, x.control]),
    [[2, 0, false], [2, 0, true], [2, 2, false], [2, 2, true], [0, 0, false], [0, 0, true]]);
  assert.deepEqual(Array.from(fixture.pixelIds), [11, 21, 11, 21, 11, 21, 11, 21, 10, 20, 10, 20]);
  const outputWords = toWords(fixture.casesFloat32), rayWords = toWords(extracted.rays);
  for (let i = 0; i < fixture.labels.length; i++) {
    const label = fixture.labels[i], original = rayWords.slice(label.eligibleIndex * 8, label.eligibleIndex * 8 + 8);
    original[3] = traceDump.traceWords[(label.traceRay * 4100 + 4 + label.step * 4) * 4 + 1];
    original[7] = 0x41880000;
    assert.deepEqual(outputWords.slice(i * 8, i * 8 + 8), original);
    assert.equal(label.tBits, original[3]);
  }
  for (let i = 0; i < 3; i++) assert.deepEqual(outputWords.slice(i * 16, i * 16 + 8), outputWords.slice(i * 16 + 8, i * 16 + 16));
  assert.equal(outputWords[0], 0x80000000); assert.equal(outputWords[1], 1); assert.equal(outputWords[6], 0x80000001);
});

test('capture, metadata, trace indices and raw words are snapshotted before the first await', async () => {
  const { capture, traceDump } = await input();
  const uniforms = capture.sections.uniforms.slice(), relief = capture.sections.relief.slice();
  const pending = buildBlendERPEnclosureFixture(capture, traceDump);
  for (const bytes of Object.values(capture.sections)) bytes.fill(99);
  capture.metadata.captureSchema = 88; traceDump.trace.indices.reverse();
  traceDump.traceWords.fill(0xffffffff); traceDump.words.fill(0); traceDump.workloadSHA256 = '0'.repeat(64);
  const fixture = await pending;
  assert.deepEqual(fixture.uniforms, uniforms); assert.deepEqual(fixture.relief, relief);
  assert.deepEqual(fixture.labels.filter(x => !x.control).map(x => x.eligibleIndex), [2, 2, 0]);
  assert.equal(fixture.counts.sourceBlendSteps, 3); assert.ok(Object.isFrozen(fixture.labels[0]));
});

test('dense/type/layout/selection/footer/state poison rejects, and workload hash prevents cross-capture pairing', async () => {
  const { capture, traceDump } = await input();
  const mutations = [
    d => { delete d.traceWords[10]; }, d => { d.traceWords[0] = -1; }, d => { d.traceWords[0] = 2 ** 32; },
    d => { d.traceWords = new Float32Array(d.traceWords); }, d => { d.traceWords.pop(); },
    d => { d.trace.indices = [0, 0]; }, d => { d.trace.indices = [3, 0]; }, d => { delete d.trace.indices[0]; },
    d => { d.trace.rowsPerRay = 4099; }, d => { d.trace.layout.step[2] = 'finite reach means parent'; },
    d => { d.trace.layout.branches[3] = 'parent'; }, d => { d.words[3] = 0; },
    d => { d.traceWords[12] = 0; }, d => { d.traceWords[16] = 0x3f800000; },
    d => { d.traceWords[17] ^= 1; }, d => { d.traceWords[24] = 0x7fc12345; },
    d => { d.traceWords[27] = 0x40a00000; }, d => { d.traceWords[28] ^= 1; },
  ];
  for (const mutate of mutations) {
    const bad = structuredClone(traceDump); mutate(bad);
    await assert.rejects(buildBlendERPEnclosureFixture(capture, bad));
  }
  const changed = { ...capture, sections: { ...capture.sections, uniforms: capture.sections.uniforms.slice() } };
  changed.sections.uniforms[10] ^= 1;
  await assert.rejects(buildBlendERPEnclosureFixture(changed, traceDump), /workload SHA-256 mismatch/);
  const accessor = structuredClone(traceDump); let called = false;
  Object.defineProperty(accessor.traceWords, '0', { get() { called = true; return 0; } });
  await assert.rejects(buildBlendERPEnclosureFixture(capture, accessor), /Own data/); assert.equal(called, false);
});

test('empty branch-3 coverage fails; typed u32 storage is accepted without converting raw float words', async () => {
  const { capture, traceDump } = await input();
  const typed = { ...traceDump, words: Uint32Array.from(traceDump.words), traceWords: Uint32Array.from(traceDump.traceWords) };
  assert.equal((await buildBlendERPEnclosureFixture(capture, typed)).counts.sourceBlendSteps, 3);
  const empty = structuredClone(traceDump);
  empty.traceWords[8] = 0x3f800000; empty.traceWords[4100 * 4 + 8] = 0x3f800000;
  for (const [r, n] of [[0, 3], [1, 1]]) for (let s = 0; s < n; s++) empty.traceWords[(r * 4100 + 4 + 4 * s) * 4 + 11] = 0x3f800000;
  await assert.rejects(buildBlendERPEnclosureFixture(capture, empty), /No original point-blend steps/);
});

test('entry uses original ro+rd*(t0+dt), canonical tangent momentum, shared field, bounded dynamic sampling and rate-only control', async () => {
  const { capture, traceDump } = await input(), fixture = await buildBlendERPEnclosureFixture(capture, traceDump);
  const entry = range(fixture.source, fixture.entryPoint).text;
  assert.equal(fixture.entryPoint, 'blendERPEnclosureMain');
  assert.match(entry, /normalize\(uCamPos\(\)-uBodyCenter\(\)\)\*\(uGravityBodyRadius\(\)\+uCameraHeight\(\)\)\+ray.origin.xyz-uCamPos\(\)/);
  assert.match(entry, /let pos=ray.origin.xyz\+ray.direction.xyz\*ray.origin.w/);
  assert.match(entry, /let nextPosition=ray.origin.xyz\+ray.direction.xyz\*\(ray.origin.w\+dt\)/);
  assert.doesNotMatch(entry, /pos\+ray.direction.xyz\*dt/);
  assert.match(entry, /trace.w>0.5&&trace.y>0.0&&trace.z>0.0/);
  assert.match(entry, /u32\(clamp\(ray.direction.w,2.0,17.0\)\)/);
  assert.match(entry, /for\(var i=1u;i<=samples;i\+\+\)/);
  assert.match(entry, /let rate=select\(trace.y,0.0,\(id.x&1u\)==1u\)/);
  assert.match(entry, /abs\(nextField-trace.x\)-rate\*rdLen\*dt/);
  assert.match(entry, /excess>0.001/); assert.match(entry, /vec4f\(admitted,maxExcess,violations,1234.0\)/);
  assert.match(entry, /!blendERPEnclosureFinite\(nextField\).*maxExcess=1e30;violations\+=1.0/s);
  assert.equal(range(fixture.source, 'globalReliefField').text, range(graph.files['specular-expand.wgsl'], 'globalReliefField').text);
  assert.equal((fixture.source.match(/@compute/g) || []).length, 1);
  assert.doesNotMatch(fixture.source, /fn capturedReliefMain\(|fn intersectGlobalReliefDistance\(|timestampWrites|timeReliefQueryPair/);
  const bindings = [...fixture.source.matchAll(/@group\(3\) @binding\((\d+)\)/g)].map(m => Number(m[1]));
  assert.deepEqual(bindings, [0, 1]);
  assert.match(fixture.scope, /NOT continuous\/portable proof/);
});

const evidence = new URL('../../../docs/evidence/planet-regression-isolation-2026-10-30/', new URL('../', import.meta.url));
const capturePath = fileURLToPath(new URL('actual-specular-tile5-frame22.airray.gz', evidence));
const dumpPath = fileURLToPath(new URL('actual-relief-branch-rows.json', evidence));
let actualFixture;
test('actual local evidence yields 1384 original blend steps and 2768 paired probes (read-only data, no GPU)', {
  skip: !existsSync(capturePath) || !existsSync(dumpPath),
}, async () => {
  const capture = await decodeTransportWorkload(new Uint8Array(gunzipSync(readFileSync(capturePath))));
  const dump = JSON.parse(readFileSync(dumpPath, 'utf8'));
  actualFixture = await buildBlendERPEnclosureFixture(capture, dump);
  assert.equal(actualFixture.counts.selectedRays, 4); assert.equal(actualFixture.counts.sourceBlendSteps, 1384);
  assert.equal(actualFixture.counts.cases, 2768); assert.equal(actualFixture.casesFloat32.length, 2768 * 8);
  assert.deepEqual(actualFixture.counts.branchSteps, [0, 2213, 487, 1384, 12]);
  const extracted = extractSpecularTileRays({ ...capture.sections, manifest: capture.metadata.manifest });
  const bits = toWords(actualFixture.casesFloat32), rays = toWords(extracted.rays);
  for (let i = 0; i < actualFixture.labels.length; i++) {
    const label = actualFixture.labels[i], start = label.eligibleIndex * 8;
    assert.deepEqual(bits.slice(i * 8, i * 8 + 3), rays.slice(start, start + 3));
    assert.deepEqual(bits.slice(i * 8 + 4, i * 8 + 7), rays.slice(start + 4, start + 7));
    assert.equal(bits[i * 8 + 3], dump.traceWords[(label.traceRay * 4100 + 4 + label.step * 4) * 4 + 1]);
  }
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga compiles the selected enclosure module, not GPU enclosure acceptance', { skip: !validator }, async () => {
  const { capture, traceDump } = await input(), fixture = await buildBlendERPEnclosureFixture(capture, traceDump);
  for (const candidate of [fixture, ...(actualFixture ? [actualFixture] : [])]) {
    const result = spawnSync(validator, [], { input: candidate.source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { actorPlateauRootsFixture, actorPlateauRootsShader, checkActorPlateauRoots,
  ACTOR_PLATEAU_ROOT_STRIDE } from '../tools/actor-plateau-roots.mjs';
import { buildActorPlateauTrace } from '../shaders/webgpu/actor-plateau-trace.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const read = name => evidence.blob(evidence.archive.cases.attribution.files['probe/' + name]);
const uniforms = read('query-uniforms-sun-0-horizon.bin');
const records = read('query-samples-sun-0-horizon.bin'), field = read('global-relief.bin');
const canonical = read('budget-candidate-atmosphere.wgsl').toString();
const selector = readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');
const window = {}; vm.runInNewContext(selector, { window });
const range = window.EngineWgslModuleSelector.functionRange;

test('record ABI replays all 273 original requests, not clipped intervals or derived spans', () => {
  const f = actorPlateauRootsFixture(uniforms, records, field);
  assert.equal(f.cases.length, 273); assert.equal(f.input.length, 273 * 48);
  assert.ok(f.cases.some(c => c.maxT !== c.capturedInterval[1]));
  f.cases.forEach((c, i) => {
    const at = c.recordIndex * 128;
    assert.ok(f.input.subarray(i * 48, i * 48 + 32).equals(records.subarray(at, at + 32)));
    assert.equal(f.input.readFloatLE(i * 48 + 12), c.minT);
    assert.equal(f.input.readFloatLE(i * 48 + 28), c.maxT);
    assert.equal(c.capturedResult, -1); assert.equal(c.capturedReturnClass, 9);
    assert.deepEqual(Array.from({ length: 4 }, (_, k) => f.input.readUInt32LE(i * 48 + 32 + k * 4)),
      [c.recordIndex, ...c.pixel, c.ordinal]);
  });
  const bad = Buffer.from(records); bad.writeFloatLE(1, 12);
  assert.throws(() => actorPlateauRootsFixture(uniforms, bad, field), /pin/);
});

test('both instrumented marchers restore exact original caps, return expressions and numeric graph', () => {
  const source = actorPlateauRootsShader(canonical, selector, 273);
  const strip = text => text.replace(/\/\* ROOT_KIND \*\/[\s\S]*?\/\* ROOT_KIND_END \*\/ /g, '');
  const original = range(canonical, 'intersectGlobalReliefDistance').text;
  assert.equal(strip(range(source, 'intersectGlobalReliefDistance').text), original);
  assert.equal(strip(range(source, 'actorPlateauOriginalRoot').text)
    .replace('fn actorPlateauOriginalRoot(', 'fn intersectGlobalReliefDistance(')
    .replaceAll('actorPlateauOriginalTrace(', 'globalReliefTraceSample('), original);
  assert.equal(strip(range(source, 'actorPlateauOriginalTrace').text).replace('fn actorPlateauOriginalTrace(', 'fn globalReliefTraceSample('),
    range(canonical, 'globalReliefTraceSample').text);
  assert.equal(strip(range(source, 'globalReliefTraceSample').text),
    range(buildActorPlateauTrace(canonical, range), 'globalReliefTraceSample').text);
  assert.equal(range(source, 'actorPlateauTrace').text,
    range(buildActorPlateauTrace(canonical, range), 'actorPlateauTrace').text);
  assert.equal(range(source, 'globalReliefField').text, range(canonical, 'globalReliefField').text);
  for (const name of ['qaRootOldKind', 'qaRootNewKind']) {
    const body = range(source, name === 'qaRootOldKind' ? 'actorPlateauOriginalRoot' : 'intersectGlobalReliefDistance').text;
    for (let kind = 1; kind <= 9; kind++) assert.equal(body.split(`${name}=${kind}u;`).length, 2);
  }
  assert.match(source, /oldTol=max\(0.05,abs\(oldRoot\)\*1.0e-6\)/);
  assert.match(source, /newTol=max\(0.05,abs\(newRoot\)\*1.0e-6\)/);
  assert.deepEqual([...source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => `${m[1]}:${m[2]}`).sort(),
    ['0:0', '0:18', '1:0', '1:1']);
  assert.throws(() => actorPlateauRootsShader(canonical + '\n', selector, 273), /pin/);
  assert.throws(() => actorPlateauRootsShader(canonical, selector, 0));
  assert.throws(() => actorPlateauRootsShader(canonical, selector, 273, {
    buildTrace: (source, range) => buildActorPlateauTrace(source, range)
      .replace('var height = globalReliefSampleHeight(ll.x, ll.y);', 'var height = 0.0;'),
  }), /changed canonical field/);
});

function output(rows) {
  const fixture = { cases: rows.map((_, i) => ({ recordIndex: i * 2, pixel: [16, 10], ordinal: i, minT: .01, maxT: 1000 })) };
  const bytes = Buffer.alloc(rows.length * ACTOR_PLATEAU_ROOT_STRIDE);
  rows.forEach(([oldKind, newKind, oldRoot = -1, newRoot = -1, oldResidual = 0, newResidual = 0], i) => {
    const at = i * ACTOR_PLATEAU_ROOT_STRIDE;
    [oldRoot, newRoot, oldResidual, newResidual, oldRoot >= 0 ? .05 : 0, newRoot >= 0 ? .05 : 0, 0, 1]
      .forEach((v, k) => bytes.writeFloatLE(v, at + k * 4));
    [oldKind, newKind, i * 2, 0x52544f4b, i, 16, 10, i].forEach((v, k) => bytes.writeUInt32LE(v, at + 32 + k * 4));
    [oldKind, newKind].forEach((kind, role) => {
      bytes.writeFloatLE(kind <= 4 ? -1e30 : 10, at + 64 + role * 8);
      bytes.writeFloatLE(kind <= 4 ? -1e30 : .1, at + 68 + role * 8);
    });
    const steps = kind => kind <= 5 ? 0 : kind === 9 ? 1024 : 1;
    const calls = kind => kind <= 4 ? 0 : steps(kind) + 1;
    [calls(oldKind), calls(newKind), 0, 0, 0, 0, 0, 1, steps(oldKind), steps(newKind), 0, 1]
      .forEach((v, k) => bytes.writeUInt32LE(v, at + 80 + k * 4));
  });
  return { fixture, bytes };
}

test('extended original reference changes only its ceiling; candidate keeps original cap', () => {
  const source = actorPlateauRootsShader(canonical, selector, 273, { referenceStepLimit: 32768 });
  const strip = text => text.replace(/\/\* ROOT_KIND \*\/[\s\S]*?\/\* ROOT_KIND_END \*\/ /g, '');
  const reference = strip(range(source, 'actorPlateauOriginalRoot').text)
    .replace('fn actorPlateauOriginalRoot(', 'fn intersectGlobalReliefDistance(')
    .replaceAll('actorPlateauOriginalTrace(', 'globalReliefTraceSample(')
    .replace('select(GLOBAL_RELIEF_MAX_STEPS, 32768,', 'select(GLOBAL_RELIEF_MAX_STEPS, 1024,');
  assert.equal(reference, range(canonical, 'intersectGlobalReliefDistance').text);
  assert.equal(strip(range(source, 'intersectGlobalReliefDistance').text), reference);
  assert.throws(() => actorPlateauRootsShader(canonical, selector, 273, { referenceStepLimit: 2048 }));
  const { fixture, bytes } = output([[9, 9]]);
  fixture.referenceStepLimit = 32768;
  bytes.writeUInt32LE(32769, 80); bytes.writeUInt32LE(32768, 112);
  assert.equal(checkActorPlateauRoots(fixture, bytes).status, 'inconclusive');
  fixture.referenceStepLimit = 1024;
  assert.throws(() => checkActorPlateauRoots(fixture, bytes));
});

test('equal iteration limits and all completed misses remain inconclusive, never root success', () => {
  for (const rows of [[[9, 9]], [[8, 8]], [[3, 3]], [[6, 6, 12, 12, .01, .01], [9, 9]]]) {
    const { fixture, bytes } = output(rows);
    const r = checkActorPlateauRoots(fixture, bytes);
    assert.equal(r.status, 'inconclusive'); assert.equal(r.passed, false);
  }
  const { fixture, bytes } = output([[9, 6, -1, 12, 0, .01]]);
  const r = checkActorPlateauRoots(fixture, bytes);
  assert.equal(r.canonicalExhaustedCandidateHit, 1);
  assert.equal(r.classificationDisagreements, 0); assert.equal(r.incomplete, 1);
});

test('completed hit/miss classification and source residual gate are independent of root-distance deltas', () => {
  const good = output([[6, 7, 12, 12.01, .01, .02], [8, 8]]);
  const r = checkActorPlateauRoots(good.fixture, good.bytes);
  assert.equal(r.status, 'observed-agreement'); assert.equal(r.hitPairs, 1);
  assert.equal(r.completedMissPairs, 1); assert.equal(r.differentRootBits, 1);
  for (const rows of [[[6, 8, 12, -1, .01, 0]], [[7, 7, 12, 12, .1, .01]]]) {
    const f = output(rows);
    assert.equal(checkActorPlateauRoots(f.fixture, f.bytes).status, 'disagreement');
  }
});

test('unwritten, nonfinite, invalid classification and identity corruption fail closed', () => {
  const { fixture, bytes } = output([[6, 6, 12, 12, .01, .01]]);
  for (const [at, value, integer] of [[0, NaN], [0, -1], [24, 1], [28, 0], [32, 0, true],
    [36, 10, true], [40, 9, true], [44, 0, true], [48, 1, true], [52, 99, true]]) {
    const bad = Buffer.from(bytes);
    if (integer) bad.writeUInt32LE(value, at); else bad.writeFloatLE(value, at);
    assert.throws(() => checkActorPlateauRoots(fixture, bad));
  }
  assert.throws(() => checkActorPlateauRoots(fixture, Buffer.alloc(bytes.length)));
  assert.throws(() => checkActorPlateauRoots(fixture, bytes.subarray(4)));
});

test('terminal progress and plateau admissions are observations, not completion', () => {
  const { fixture, bytes } = output([[9, 9]]);
  bytes.writeFloatLE(20, 72);
  bytes.writeUInt32LE(100, 88);
  bytes.writeUInt32LE(2, 100);
  const r = checkActorPlateauRoots(fixture, bytes);
  assert.equal(r.passed, false); assert.equal(r.status, 'inconclusive');
  assert.equal(r.progress.plateauAdmissions, 100);
  assert.equal(r.progress.raysWithAdmissions, 1);
  assert.equal(r.progress.candidateFurther, 1);
  assert.equal(r.progress.oldTraceCalls, 1025);
  assert.equal(r.progress.newIterations, 1024);
  assert.equal(r.progress.newEqualEndpoints, 2);
  assert.equal(r.terminal[0].newT, 20);
  for (const [at, value, integer] of [[64, NaN], [72, -1], [80, 0, true], [88, 1026, true],
    [92, 1, true], [96, 1025, true], [104, 1, true], [108, 0, true],
    [112, 1023, true], [116, 1025, true], [120, 1, true], [124, 0, true]]) {
    const bad = Buffer.from(bytes);
    if (integer) bad.writeUInt32LE(value, at); else bad.writeFloatLE(value, at);
    assert.throws(() => checkActorPlateauRoots(fixture, bad));
  }
});

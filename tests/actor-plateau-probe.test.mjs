import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { actorPlateauFixture, actorPlateauShader, checkActorPlateau } from '../tools/actor-plateau-probe.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const load = name => evidence.blob(evidence.archive.cases.attribution.files['probe/' + name]);
const uniforms = load('query-uniforms-sun-0-horizon.bin');
const records = load('query-samples-sun-0-horizon.bin');
const field = load('global-relief.bin');
const canonical = load('budget-candidate-atmosphere.wgsl');
const selector = readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(selector, { window });
const range = window.EngineWgslModuleSelector.functionRange;

test('pinned complete inputs produce 2457 ray contexts and four labeled direction-derived controls', () => {
  for (const [bytes, length, sha] of [
    [uniforms, 496, '9c37779fa57f2e4accc34b7bd4fc84cad22dc3bea5375c85d88f7c7c0e49d054'],
    [records, 393216, 'd86cd85596cdc8c2063de03b2e8b6a1fadfbee4a7b0db53fba07c7078a6f95b6'],
    [field, 12886552, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945'],
    [canonical, 69058, '2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5'],
  ]) {
    assert.equal(bytes.length, length);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha);
  }
  const f = actorPlateauFixture(uniforms, records, field);
  assert.equal(f.contexts.length, 2461); assert.equal(f.cases.length, 12305);
  assert.equal(f.input.length, 12305 * 48);
  assert.equal(f.contexts.filter(c => c.derivedControl).length, 4);
  const actor = field.readFloatLE(60);
  const east = [8, 9, 10].map(k => field.readFloatLE((actor + k) * 4));
  for (const [i, c] of f.cases.entries()) {
    const context = f.contexts[c.context];
    assert.equal(f.input.readFloatLE(i * 48 + 32), c.t);
    for (let k = 0; k < 3; k++) {
      assert.equal(f.input.readFloatLE(i * 48 + k * 4), Math.fround(context.origin[k]));
      assert.equal(f.input.readFloatLE(i * 48 + 16 + k * 4), Math.fround(context.direction[k]));
    }
    if (context.derivedControl) {
      assert.deepEqual(context.direction, east);
      assert.equal(context.controlDomain.status, 'bounded');
      assert.equal(context.controlDomain.gpuCertified, false);
    }
  }
});

test('actual pinned shader retains original trace and exact tangent construction with only QA bindings', () => {
  const code = actorPlateauShader(canonical.toString(), selector, 12305);
  assert.equal(range(code, 'actorPlateauOriginalTrace').text.replace('fn actorPlateauOriginalTrace(', 'fn globalReliefTraceSample('),
    range(canonical.toString(), 'globalReliefTraceSample').text);
  assert.equal(range(code, 'globalReliefField').text, range(canonical.toString(), 'globalReliefField').text);
  assert.match(code, /let bodyRayOrigin=normalize\(uCamPos\(\)-uBodyCenter\(\)\)\*\(R\+uCameraHeight\(\)\)\+c.ro.xyz-uCamPos\(\);/);
  assert.ok(code.includes('let tangentSpeed=min(rdLen,length(cross(bodyRayOrigin,c.rd.xyz))/(R+globalRelief[4]));'));
  assert.match(code, /globalRelief\[0\]==4.0 && actorDistance<=1.0 && cameraDistance<=1.0/);
  for (const prefix of ['old', 'new']) {
    assert.ok(code.includes(`var ${prefix}Rate=${prefix}Trace.y*rdLen;`));
    assert.ok(code.includes(`if(globalRelief[0]>=3.0 && ${prefix}Trace.w<0.5)`));
    assert.ok(code.includes(`${prefix}Rate=min(${prefix}Rate,rdLen+sqrt(max(0.0,${prefix}Trace.y*${prefix}Trace.y-1.0))*tangentSpeed);`));
  }
  assert.ok(code.includes('vec4f(oldRate,newRate,0.0,1.0)'));
  assert.ok(code.includes('globalReliefSampleHeight(ll.x,ll.y),globalReliefPointSample(pos).x,globalReliefPointSampleAt(camera,pos).x,1.0'));
  const bindings = [...code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => `${m[1]}:${m[2]}`).sort();
  assert.deepEqual(bindings, ['0:0', '0:18', '1:0', '1:1']);
  assert.throws(() => actorPlateauShader(canonical.toString(), selector, 0));
  assert.throws(() => actorPlateauShader(canonical.toString().replace('fn globalReliefField(', 'fn driftedField('), selector, 1));
});

function synthetic() {
  const fixture = { contexts: ['captured', 'captured', 'actor-blend', 'camera-correction'].map(name => ({ name })),
    cases: [0, 1, 2, 3].map(context => ({ context })) };
  const bytes = Buffer.alloc(4 * 96);
  const rows = [
    [10, 4, 1e30, 0, 10, 1, 20, 1, -1, -1, 1, 1, 0, 1, 1, 1],
    [10, 4, 1e30, 0, 10, 4, 1e30, 0, 2, -1, 0, 1, 0, 1, 1, 1],
    [10, 4, 1e30, 0, 10, 4, 1e30, 0, -1, -1, 0, .5, 0, 1, 1, 1],
    [10, 4, 1e30, 0, 10, 4, 1e30, 0, -1, -1, 0, 0, .5, .5, 1, 1],
  ];
  rows.forEach((row, i) => [...row, 4, i === 0 ? 1 : 4, 0, 1, 10, 12, 14, 1]
    .forEach((v, k) => bytes.writeFloatLE(v, i * 96 + k * 4)));
  return { fixture, bytes };
}

test('Naga validates the actual six-vector QA output module', t => {
  const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
  if (!existsSync(validator)) { t.skip('WGSL validator unavailable'); return; }
  const input = actorPlateauShader(canonical.toString(), selector, 12305);
  const result = spawnSync(validator, [], { input, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('checker accepts nontrivial contract observations, not all-zero or all-rejected data', () => {
  const { fixture, bytes } = synthetic();
  const result = checkActorPlateau(fixture, bytes);
  assert.equal(result.admitted, 1); assert.equal(result.rejected, 3);
  assert.equal(result.actorBlend, 1); assert.equal(result.cameraCorrection, 1);
  assert.equal(result.runtimeAdmitted, false);
  assert.throws(() => checkActorPlateau(fixture, Buffer.alloc(bytes.length)));
});

test('checker rejects field-bit, fallback, guard, rate, reach, control and nonfinite corruption', () => {
  const { fixture, bytes } = synthetic();
  for (const [row, word, value] of [
    [0, 4, 11], [1, 5, 3], [0, 8, 2], [0, 10, .5], [0, 3, 1], [0, 7, 0],
    [0, 5, 4], [0, 6, 1], [0, 11, .9], [0, 12, .1], [0, 14, 0],
    [0, 15, 2], [2, 11, 1], [3, 12, 0], [1, 9, NaN],
    [0, 16, 0], [0, 17, 0], [0, 17, 4], [0, 17, 2],
    [0, 18, 1], [0, 19, 0], [1, 17, 3],
    [0, 23, 0], [2, 21, 10], [3, 22, 10], [0, 20, NaN],
  ]) {
    const bad = Buffer.from(bytes); bad.writeFloatLE(value, row * 96 + word * 4);
    assert.throws(() => checkActorPlateau(fixture, bad), `row ${row} word ${word}`);
  }
  assert.throws(() => checkActorPlateau(fixture, bytes.subarray(4)));
  const rejected = Buffer.from(bytes); bytes.copy(rejected, 16, 0, 16); rejected.writeFloatLE(0, 40);
  rejected.writeFloatLE(4, 68);
  assert.throws(() => checkActorPlateau(fixture, rejected), /nontrivial/);
});

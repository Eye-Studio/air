import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {canonicalReliefFieldShader, checkCanonicalReliefField} from '../tools/canonical-relief-field-source.mjs';
import {reliefFieldGpuShader} from '../tools/relief-field-gpu-probe.mjs';
const e = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const canonical = e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const selector = readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');
const window = {}; vm.runInNewContext(selector, {window});
const {functionRange} = window.EngineWgslModuleSelector;

test('opt-in tight weight bounds preserve full scalar field and default source',()=>{
 const before=canonicalReliefFieldShader(canonical,selector,{portableAngles:true});
 assert.equal(before,canonicalReliefFieldShader(canonical,selector,{portableAngles:true,tightSmoothstep:false}));
 const after=canonicalReliefFieldShader(canonical,selector,{portableAngles:true,tightSmoothstep:true});
 for(const name of ['globalReliefField','pointHeightCoordinate','airReliefFieldBounds'])
  assert.equal(functionRange(before,name).text,functionRange(after,name).text);
 for(const name of ['airIvPointAxisWeight','airPointActorMaskBounds'])
  assert.match(functionRange(after,name).text,/return airIvSmoothstepTight\(t\);/);
 assert.throws(()=>canonicalReliefFieldShader(canonical,selector,{tightSmoothstep:1}),/boolean/);
});
test('canonical bridge preserves exact scalar functions and removes changed-angle helper', () => {
  for (const envelopeCover of [false, true]) {
    const source = canonicalReliefFieldShader(canonical, selector, {envelopeCover});
    for (const name of ['globalReliefField', 'pointHeightCoordinate']) assert.equal(functionRange(source, name).text, functionRange(canonical, name).text);
    assert.ok(!source.includes('fn pointHeightAngleFinite('));
    assert.ok(!source.includes('fn airIvFinitePointAngle('));
    const bounds = functionRange(source, 'airPointCoordinateBounds').text;
    assert.equal(bounds.split('airIvPointAtan(').length, 3);
    assert.ok(source.includes('value.x < -0.99')); // Existing parent asin domain remains.
    assert.ok(source.includes('y.y<=-1.1754943508222875e-38')); // No zero-cross atan admission.
  }
});
test('canonical mix never uses opaque actor policy or skips parent/camera bounds', () => {
  const source = canonicalReliefFieldShader(canonical, selector);
  const field = functionRange(source, 'airReliefFieldBounds').text;
  assert.ok(!field.includes('vec4u(1u,0u,0u,0u)'));
  for (const call of ['airParentCoordinateBounds(', 'airParentGridHeightBounds(', 'airHeightPolynomialBounds(', 'globalReliefPointFrameAt(']) assert.ok(field.includes(call));
  assert.ok(field.includes('vec4u(2u,0u,0u,0u)'));
  const old = functionRange(reliefFieldGpuShader(canonical, selector), 'airReliefFieldBounds').text;
  assert.ok(old.includes('vec4u(1u,0u,0u,0u)')); // Legacy QA default is unchanged.
});
test('canonical source drift and malformed backend flags reject before assembly', () => {
  assert.throws(() => canonicalReliefFieldShader(canonical.replace('let q = position - frame.anchor.xyz;', 'let q = position;'), selector));
  assert.throws(() => canonicalReliefFieldShader(canonical, selector, {envelopeCover: 1}));
});

test('portable angles keeps changed scalar policy with matching bounds but exact original full mix',()=>{
  for(const envelopeCover of [false,true]){
    const source=canonicalReliefFieldShader(canonical,selector,{envelopeCover,portableAngles:true});
    assert.equal(functionRange(source,'globalReliefField').text,functionRange(canonical,'globalReliefField').text);
    assert.ok(functionRange(source,'pointHeightAngleFinite'));
    assert.match(functionRange(source,'pointHeightCoordinate').text,/pointHeightAngleFinite\(/);
    assert.ok(functionRange(source,'airIvFinitePointAngle'));
    assert.equal(functionRange(source,'airPointCoordinateBounds').text.split('airIvFinitePointAngle(').length,3);
    const field=functionRange(source,'airReliefFieldBounds').text;
    assert.doesNotMatch(field,/vec4u\(1u,0u,0u,0u\)/);
    assert.match(field,/airHeightPolynomialBounds\(/);
  }
  for(const portableAngles of [null,0,1,'true',{}])
    assert.throws(()=>canonicalReliefFieldShader(canonical,selector,{portableAngles}),/boolean/);
});

test('default false bytes remain identical, including retained canonical cover shader',()=>{
  for(const envelopeCover of [false,true])assert.equal(canonicalReliefFieldShader(canonical,selector,{envelopeCover}),
    canonicalReliefFieldShader(canonical,selector,{envelopeCover,portableAngles:false}));
  const archive=loadRocketEvidence(new URL('../docs/evidence/relief-canonical-field-20261112/',import.meta.url),[]);
  assert.equal(canonicalReliefFieldShader(canonical,selector,{envelopeCover:true}),
    archive.blob(archive.archive.cases.field.files['probe/shader.wgsl']).toString());
});
test('canonical checker rejects opaque policy, narrowed bounds, scalar drift and all UNKNOWN', () => {
  const field = loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/', import.meta.url), []);
  const original = field.blob(field.archive.cases.field.files['probe/actual.bin']);
  const historical = Buffer.concat(Array.from({length: original.length / 240}, (_, i) => original.subarray(i * 240 + 80, i * 240 + 240)));
  assert.throws(() => checkCanonicalReliefField(original, historical));
  const candidate = Buffer.from(original); let known = -1;
  const unknown = (bytes, at) => {for (let k = 0; k < 8; k++) {bytes.writeFloatLE(1, at + k * 8); bytes.writeFloatLE(-1, at + k * 8 + 4);} bytes.writeUInt32LE(0, at + 64);};
  for (let at = 0; at < candidate.length; at += 240) if (candidate.readUInt32LE(at + 64) === 1) unknown(candidate, at); else if (candidate.readUInt32LE(at + 64) === 2) known = at;
  // Synthetic checker control only, not a canonical GPU recording.
  assert.ok(checkCanonicalReliefField(candidate, historical).bounded > 0);
  const narrowed = Buffer.from(candidate); narrowed.writeFloatLE(1e9, known); narrowed.writeFloatLE(1e9, known + 4);
  assert.throws(() => checkCanonicalReliefField(narrowed, historical));
  const drift = Buffer.from(candidate); drift[80] ^= 1;
  assert.throws(() => checkCanonicalReliefField(drift, historical));
  assert.throws(() => checkCanonicalReliefField(candidate.subarray(0, 240), historical.subarray(0, 160)));
  const malformed = Buffer.from(candidate); const invalidAt = Array.from({length: candidate.length / 240}, (_, i) => i * 240).find(at => candidate.readUInt32LE(at + 64) === 0);
  malformed.writeFloatLE(0, invalidAt);
  assert.throws(() => checkCanonicalReliefField(malformed, historical));
  const empty = Buffer.from(candidate); for (let at = 0; at < empty.length; at += 240) unknown(empty, at);
  assert.throws(() => checkCanonicalReliefField(empty, historical));
});

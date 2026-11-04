import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { applyFineParentTraceBounds } from '../shaders/webgpu/fine-parent-trace-bounds.mjs';
import { specializeSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-source.mjs';
import { specializePointPairReliefSource } from '../shaders/webgpu/point-pair-relief-source.mjs';
import { fuseSinglePointTraceSample } from '../shaders/webgpu/point-sample-fusion.mjs';

const context = { window: {} };
vm.createContext(context);
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
vm.runInContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), context);
const source = context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();

test('default is byte-identical and requires an explicit boolean', () => {
  assert.equal(applyFineParentTraceBounds(source), source);
  assert.equal(applyFineParentTraceBounds(source, { enabled: false }), source);
  assert.throws(() => applyFineParentTraceBounds(source, { enabled: 1 }), TypeError);
  assert.throws(() => applyFineParentTraceBounds(null), TypeError);
});

test('routing extends header authorization but canonical sampling, field and normals remain exact', () => {
  const result = applyFineParentTraceBounds(source, { enabled: true });
  const start = source.indexOf('fn globalReliefTraceSample('), end = source.indexOf('fn globalReliefNormal(');
  assert.ok(start > 0 && end > start);
  const samplingStart = source.indexOf('fn globalReliefReadElev(');
  assert.ok(result.includes(source.slice(samplingStart, start)));
  assert.ok(result.endsWith(source.slice(end)));
  assert.ok(result.includes('return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);'));
  assert.ok(result.includes('altitude - globalReliefCoarseHeight(ll.x, ll.y)'));
  assert.ok(result.includes('return vec4f(field, parentL, distance, 1.0)'));
  assert.ok(result.includes('return vec4f(parent.xyz, 0.0)'));
  assert.equal((result.match(/fn fineParentDomainTraceSample\(/g) || []).length, 1);
});

test('invalid source shapes reject instead of silently weakening a bound', () => {
  const changed = applyFineParentTraceBounds(source, { enabled: true });
  assert.throws(() => applyFineParentTraceBounds(changed, { enabled: true }), /already/);
  assert.throws(() => applyFineParentTraceBounds('', { enabled: true }), /header/);
  assert.throws(() => applyFineParentTraceBounds(source.replace(
    'return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);',
    'return vec4f(globalReliefField(pos), globalRelief[6], 1e29, 0.0);'), { enabled: true }), /anchor/);
});

test('optional metadata rejects dual-fine parents, caps point entry and bounds every read', () => {
  const result = applyFineParentTraceBounds(source, { enabled: true });
  assert.ok(result.includes('globalRelief[0] != 1.0'));
  assert.ok(result.includes('d + 16u > arrayLength(&globalRelief)'));
  assert.ok(result.includes('parentPointer != f32(d)'));
  assert.ok(result.includes('let hinted = cameraPointer == f32(need + 602u * 602u)'));
  assert.ok(result.includes('parentEnd == need + 602u * 602u + 16u'));
  assert.ok(result.includes('globalRelief[u32(globalRelief[15])] != 1.0'));
  assert.ok(result.includes('min(parentDomain.z, distance)'));
  assert.ok(result.includes('return legacy || hinted'));
  assert.ok(result.includes('parentL <= globalRelief[6]'));
  assert.ok(result.includes('radius >= minimumRadius'));
  assert.ok(result.includes('distance > 1.0'));
  assert.ok(result.includes('globalRelief[d + 15u]'));
  assert.ok(result.includes('max(sphereDistance, max(longitudeDistance, latitudeDistance)) - guard'));
  assert.ok(result.includes('radius * 0.5 * max(southSine - direction.y, direction.y - northSine)'));
  assert.equal((result.match(/@binding/g) || []).length, (source.match(/@binding/g) || []).length);
});

test('point specializations and fused point callers retain their pins and admit optional metadata afterward', () => {
  const range = context.window.EngineWgslModuleSelector.functionRange;
  const single = specializeSinglePointReliefSource(source, range);
  const pair = specializePointPairReliefSource(source, range);
  for (const [capability, text] of [['single-point-v3', single], ['point-pair-v3-v4', pair],
    ['single-point-v3', fuseSinglePointTraceSample(single, range)]]) {
    const result = applyFineParentTraceBounds(text, { enabled: true, capability });
    assert.ok(result.includes('parentEnd == fineEnd + 16u'));
    assert.ok(result.includes('min(parentDomain.z, distance)'));
    assert.equal(applyFineParentTraceBounds(text, { capability }), text);
  }
});

test('header-only stages accept the same extension without reintroducing unreachable tracing code', () => {
  const header = context.window.EngineWgslModuleSelector.functionRange(source, 'globalReliefHeaderOk').text;
  const result = applyFineParentTraceBounds(header, { enabled: true });
  assert.ok(result.includes('return legacy || hinted'));
  assert.ok(!result.includes('fn fineParentDomainTraceSample('));
});

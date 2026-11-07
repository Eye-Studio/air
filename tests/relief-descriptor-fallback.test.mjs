import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reliefDescriptorFallbackSource, reliefDescriptorFallbackCapture } from '../tools/relief-descriptor-fallback-capture.mjs';

const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
const path = fileURLToPath(new URL('../.air-agents/relief-regional-expand-20261107.airspc', import.meta.url));
const bytes = existsSync(path) ? readFileSync(path) : null;
const meta = b => JSON.parse(b.subarray(16, 16 + b.readUInt32LE(8)));
const solar = bytes && meta(bytes).manifest.stages[3].code;
const fn = (s, n) => selector.functionRange(s, n).text;

function packet(w = 2, h = 2) {
  const d = 16 + w * h, p = new Float32Array(d + 49);
  p.set([3, 1, w, h, 0, 1, 2]); p[15] = d;
  p[d] = 1; p[d + 2] = d + 40; p[d + 3] = 1;
  p[d + 11] = p[d + 15] = 3; p[d + 32] = 1; p[d + 33] = 3855; p[d + 36] = 1;
  return p;
}
function header(source, p) {
  const body = fn(source, 'globalReliefHeaderOk').slice('fn globalReliefHeaderOk() -> bool {'.length, -1)
    .replaceAll('arrayLength(&globalRelief)', 'globalRelief.length').replace(/\b(\d+)u\b/g, '$1');
  return new Function('globalRelief', 'globalReliefIndexOk', 'u32', 'f32', 'floor', 'abs',
    'GLOBAL_RELIEF_HDR', 'GLOBAL_RELIEF_MAX_W', 'GLOBAL_RELIEF_MAX_H', body)
    (p, i => i >= 0 && i < p.length, v => v >>> 0, Math.fround, Math.floor, Math.abs, 16, 4320, 2160);
}
function guardPrefix(source, p) {
  const root = fn(source, 'intersectGlobalReliefDistance');
  const prefix = root.slice(root.indexOf('{') + 1, root.indexOf('  let R ='));
  let calls = 0;
  const value = new Function('globalReliefEnabled', 'traceWitness', prefix + '\ntraceWitness(); return 1;')
    (() => header(source, p), () => calls++);
  return { value, calls };
}

test('literal audited header implies descriptor >=20, including malformed-header controls', { skip: !solar }, () => {
  for (let w = 2; w <= 9; w++) for (let h = 2; h <= 9; h++) {
    const p = packet(w, h); assert.equal(header(solar, p), true);
    assert.ok(p[15] >= 20); assert.ok((p[15] >>> 0) > 0);
    assert.deepEqual(guardPrefix(solar, p), { value: 1, calls: 1 });
  }
  for (const value of [0, -1, 1, 19, 19.5, 20.5, NaN, Infinity, -Infinity, 2 ** 32]) {
    const p = packet(); p[15] = value; assert.equal(header(solar, p), false);
    assert.deepEqual(guardPrefix(solar, p), { value: -1, calls: 0 });
  }
  for (const n of [0, 15, 19, 59, 68]) assert.equal(header(solar, packet().slice(0, n)), false);
  for (const [index, value] of [[0, 4], [1, 0], [2, 1], [2, 2.5], [2, NaN], [3, Infinity],
    [20, 2], [21, 1], [22, 59], [52, 0]]) {
    const p = packet(); p[index] = value; assert.equal(header(solar, p), false);
  }
});

test('strict root/header dominance, sole field caller and unchanged surviving functions', { skip: !solar }, () => {
  const result = reliefDescriptorFallbackSource(solar, selector);
  const root = fn(solar, 'intersectGlobalReliefDistance');
  const guard = root.indexOf('if (!globalReliefEnabled()) { return miss; }');
  assert.ok(guard >= 0 && guard < root.indexOf('globalReliefTraceSample('));
  assert.equal(fn(solar, 'globalReliefEnabled'), 'fn globalReliefEnabled() -> bool {\n  return globalReliefHeaderOk();\n}');
  assert.equal([...selector.maskStageComments(solar).matchAll(/\bglobalReliefField\s*\(/g)].length, 2);
  assert.equal([...selector.maskStageComments(solar).matchAll(/\bglobalReliefTraceSample\s*\(/g)].length, 3);
  assert.equal([...selector.maskStageComments(root).matchAll(/\bglobalReliefTraceSample\s*\(/g)].length, 2);
  assert.equal(fn(solar, 'globalReliefTraceSample').split('localDescriptor = d;').length, 2);
  assert.doesNotMatch(result, /\bglobalReliefField\s*\(/);
  for (const match of selector.maskStageComments(result).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (match[1] !== 'globalReliefTraceSample') assert.equal(fn(result, match[1]), fn(solar, match[1]));
  }
  assert.ok(result.length < solar.length);
  for (const mutated of [solar.replace('raw >= f32(need)', 'raw >= 0.0'),
    solar.replace('if (!globalReliefEnabled())', 'if (false)'),
    solar.replace('var localDescriptor = d;', 'var localDescriptor = d; localDescriptor = 0u;'),
    solar + '\nfn extraTrace() -> vec4f { return globalReliefTraceSample(vec3f(0.0), vec3f(1.0), 0.0); }',
    solar + '\nfn extra() -> f32 { return globalReliefField(vec3f(0.0)); }', result]) {
    assert.throws(() => reliefDescriptorFallbackSource(mutated, selector));
  }
});

test('capture changes only Solar code and preserves all binary inputs and metadata', { skip: !bytes }, () => {
  const next = reliefDescriptorFallbackCapture(bytes, selector), before = meta(bytes), after = meta(next);
  assert.equal(before.inputs.filter(x => x.id === 'group0:18').length, 1);
  assert.equal(new Set(before.inputs.map(x => x.id)).size, before.inputs.length);
  assert.ok(before.output.every(x => x.id !== 'group0:18'));
  for (const stage of before.manifest.stages) {
    const entries = stage.bindGroups[0].entries.filter(x => x.binding === 18);
    assert.equal(entries.length, 1); assert.equal(entries[0].buffer.type, 'read-only-storage');
  }
  assert.deepEqual(next.subarray(16 + next.readUInt32LE(8)), bytes.subarray(16 + bytes.readUInt32LE(8)));
  assert.notEqual(after.manifest.stages[3].code, before.manifest.stages[3].code);
  after.manifest.stages[3].code = before.manifest.stages[3].code;
  assert.deepEqual(after, before); assert.throws(() => reliefDescriptorFallbackCapture(next, selector));
});

const validator = 'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe';
test('actual Naga validates the pruned Solar module', { skip: !solar || !existsSync(validator) }, () => {
  const run = spawnSync(validator, [], { input: reliefDescriptorFallbackSource(solar, selector),
    encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
});

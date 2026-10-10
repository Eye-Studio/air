import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const SHADER_PATH = 'shaders/webgpu/character-shadow-refit.js';
// Verified against cf9166ac's runtime WGSL; works in shallow/source-only checkouts.
const BASELINE_SHA256 = '0a67c679ea4dc0022eab73b7385939c0c6ef68b4b498fe2147b93233608b530d';
const poison = 0xdeadbeef;

function loadShaders(jsText) {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(jsText, context);
  const api = context.window.EngineCharacterShadowRefitShaders;
  assert.ok(api && typeof api.source === 'string');
  return api;
}

const currentJs = readFileSync(new URL(`../${SHADER_PATH}`, import.meta.url), 'utf8');
const current = loadShaders(currentJs);

// Independent CPU specification for reset geometry admission (not WGSL execution).
function cpuGeometryResetOracle(shapeX, epoch, mode, admission) {
  assert.ok(Number.isInteger(shapeX) && shapeX >= 0 && shapeX <= 0xffffffff);
  assert.ok(Number.isInteger(epoch) && epoch >= 0 && epoch <= 0xffffffff);
  assert.ok(Number.isInteger(mode) && mode >= 0 && mode <= 0xffffffff);
  assert.ok(Array.isArray(admission));
  const ok = admission.length >= 4
    && epoch >= 1 && epoch <= 0xffffff
    && shapeX >= 1 && shapeX <= 131072
    && mode === 1
    && admission[0] === epoch
    && admission[1] === 0
    && admission[2] === 0
    && admission[3] === shapeX;
  return ok ? 0 : 1;
}

const validShape = 65;
const validEpoch = 7;
const validMode = 1;
const admitted = [validEpoch, 0, 0, validShape];

test('CPU runtime WGSL matches verified baseline digest (not a rendering approximation)', () => {
  assert.equal(createHash('sha256').update(current.source).digest('hex'), BASELINE_SHA256);
  assert.equal(typeof current.gpuGeometrySource, 'string');
  assert.notEqual(current.gpuGeometrySource, current.source);
});

test('gpuGeometrySource is derived from CPU source: shared math retained, no second template', () => {
  assert.ok(!currentJs.includes('const gpuGeometrySource'));
  assert.ok(currentJs.includes('buildGpuGeometrySource(source)'));
  for (const fragment of [
    'fn shadowRefitFinite(v: f32) -> bool',
    'let q = params.model * vec4f(pose[p], pose[p + 1u], pose[p + 2u], 1.0);',
    'output[o + 15u] = 0.0;',
    'shadowRefitBounds(node,',
  ]) {
    assert.ok(current.source.includes(fragment), fragment);
    assert.ok(current.gpuGeometrySource.includes(fragment), fragment);
  }
});

test('gpuGeometrySource ABI: binding6 geometryAdmission and six storage total (source only)', () => {
  const g = current.gpuGeometrySource;
  assert.match(g, /@group\(0\) @binding\(6\) var<storage, read> geometryAdmission: array<u32>;/);
  assert.equal((g.match(/@binding\(/g) ?? []).length, 7);
  assert.equal((g.match(/var<storage/g) ?? []).length, 6);
  assert.match(g, /phase: vec4u, \/\/ reduction metadata offset\/count; z epoch, w=1 exact GPU mode/);
  assert.match(current.source, /zw reserved/);
  assert.doesNotMatch(current.source, /geometryAdmission/);
});

test('gpuGeometrySource reset/transform geometry guards (not GPU compile)', () => {
  const g = current.gpuGeometrySource;
  assert.match(g, /fn shadowRefitGeometryValid\(\) -> bool/);
  assert.match(g, /arrayLength\(&geometryAdmission\) < 4u/);
  assert.match(g, /epoch < 1u \|\| epoch > 0xffffffu/);
  assert.match(g, /params\.shape\.x < 1u \|\| params\.shape\.x > 131072u/);
  assert.match(g, /params\.phase\.w != 1u/);
  assert.match(g, /geometryAdmission\[0\] != epoch/);
  assert.match(g, /geometryAdmission\[1\] != 0u/);
  assert.match(g, /geometryAdmission\[2\] != 0u/);
  assert.match(g, /geometryAdmission\[3\] != params\.shape\.x/);
  assert.match(g, /atomicStore\(&status\[4\], select\(1u, 0u, shadowRefitGeometryValid\(\)\)\);/);
  assert.match(g, /atomicStore\(&status\[0\], 1u\);/);
  const transform = g.indexOf('fn shadowRefitTransform');
  const statusGuard = g.indexOf('if (atomicLoad(&status[4]) != 0u) { return; }', transform);
  const poseRead = g.indexOf('pose[p]', statusGuard);
  assert.ok(transform >= 0 && statusGuard > transform && poseRead > statusGuard);
  assert.match(current.source, /atomicStore\(&status, 0u\);/);
  assert.doesNotMatch(current.source, /shadowRefitGeometryValid/);
});

test('GPU refit final admission requires all dispatch counts; reset alone never admits',()=>{
  const g=current.gpuGeometrySource;
  for(const word of [1,2,3])assert.ok(g.includes(`atomicAdd(&status[${word}], 1u);`));
  for(const [word,count] of [[1,'params.shape.x'],[2,'params.shape.y'],[3,'params.shape.z - params.shape.y']])
    assert.ok(g.includes(`atomicLoad(&status[${word}]) == ${count}`));
  assert.ok(g.includes('fn shadowRefitFinalize()'));
  assert.ok(g.includes('atomicStore(&status[0], select(1u, 0u, valid));'));
  assert.doesNotMatch(current.source,/shadowRefitFinalize|status\[/);
});

test('CPU oracle accepts valid finalized admission including inclusive bounds', () => {
  for (const epoch of [1, validEpoch, 0xffffff]) {
    for (const count of [1, validShape, 131072]) {
      assert.equal(cpuGeometryResetOracle(count, epoch, 1, [epoch, 0, 0, count]), 0);
    }
  }
});

test('CPU oracle epoch bounds refuse zero and above 0xffffff', () => {
  for (const epoch of [0, 0x1000000, 0xffffffff, poison]) {
    assert.equal(cpuGeometryResetOracle(validShape, epoch, validMode, [epoch, 0, 0, validShape]), 1);
  }
  assert.equal(cpuGeometryResetOracle(validShape, validEpoch, validMode, [validEpoch + 1, 0, 0, validShape]), 1);
});

test('CPU oracle poisons every admission word', () => {
  for (let word = 0; word < 4; word++) {
    const record = [...admitted];
    record[word] = poison;
    assert.equal(cpuGeometryResetOracle(validShape, validEpoch, validMode, record), 1);
  }
});

test('CPU oracle missing pack/finalize keeps nonzero reset status', () => {
  for (const record of [
    [validEpoch, 1, 0, 0],
    [validEpoch, 1, 0, validShape],
    [validEpoch, 0, 0, 0],
    [validEpoch, 0, 0, validShape - 1],
    [validEpoch, 0, 0, validShape + 1],
    [validEpoch, 0, 1, validShape],
  ]) {
    assert.equal(cpuGeometryResetOracle(validShape, validEpoch, validMode, record), 1);
  }
});

test('CPU oracle stale mode and vertex bounds refuse', () => {
  for (const mode of [0, 2, poison, 0xffffffff]) {
    assert.equal(cpuGeometryResetOracle(validShape, validEpoch, mode, admitted), 1);
  }
  for (const count of [0, 131073, 0xffffffff]) {
    assert.equal(cpuGeometryResetOracle(count, validEpoch, validMode, [validEpoch, 0, 0, count]), 1);
  }
});

test('CPU oracle short admission refuses', () => {
  for (let length = 0; length < 4; length++) {
    assert.equal(cpuGeometryResetOracle(validShape, validEpoch, validMode, admitted.slice(0, length)), 1);
  }
  assert.equal(cpuGeometryResetOracle(validShape, validEpoch, validMode, [...admitted, poison]), 0);
});

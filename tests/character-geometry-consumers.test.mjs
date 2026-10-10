import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../shaders/compute/character-geometry-consumers.wgsl', import.meta.url), 'utf8');
const poison = 0xdeadbeef;

// Independent CPU specification only: these tests do NOT execute or compile WGSL.
function cpuDrawGateOracle(params, admission, output, invocation = [0, 0, 0]) {
  const result = [...output];
  if (invocation.some(value => value !== 0) || result.length < 5) return result;
  result.fill(0, 0, 5);
  assert.equal(params.length, 4);
  assert.ok(params.every(value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff));
  if (admission.length < 4) return result;
  const [indexCount, vertexCount, epoch, reserved] = params;
  const accepted = reserved === 0 && epoch >= 1 && epoch <= 16777215 &&
    vertexCount >= 1 && vertexCount <= 131072 && indexCount > 0 &&
    indexCount % 3 === 0 && admission[0] === epoch && admission[1] === 0 &&
    admission[2] === 0 && admission[3] === vertexCount;
  if (accepted) result.splice(0, 5, indexCount, 1, 0, 0, 0);
  return result;
}

const params = [6, 65, 7, 0];
const admitted = [7, 0, 0, 65];
const poisonedOutput = () => Array(8).fill(poison);
const cleared = [0, 0, 0, 0, 0, poison, poison, poison];

test('CPU oracle accepts exact admission including inclusive epoch/vertex/index bounds', () => {
  for (const epoch of [1, 7, 0xffffff]) {
    for (const count of [1, 65, 131072]) {
      for (const indices of [3, 6, 0xffffffff]) {
        assert.deepEqual(cpuDrawGateOracle([indices, count, epoch, 0], [epoch, 0, 0, count], poisonedOutput()),
          [indices, 1, 0, 0, 0, poison, poison, poison]);
      }
    }
  }
});

test('CPU oracle bounds: malformed counts, epoch and reserved words clear reused draws', () => {
  for (const [word, values] of [[0, [0, 1, 2, 4, 0xfffffffe]], [1, [0, 131073, 0xffffffff]],
    [2, [0, 0x1000000, 0xffffffff]], [3, [1, poison, 0xffffffff]]]) {
    for (const value of values) {
      const altered = [...params];
      altered[word] = value;
      assert.deepEqual(cpuDrawGateOracle(altered, admitted, poisonedOutput()), cleared);
    }
  }
});

test('CPU oracle shape: short admission clears, short output is untouched, suffix is preserved', () => {
  for (let length = 0; length < 4; length++) {
    assert.deepEqual(cpuDrawGateOracle(params, admitted.slice(0, length), poisonedOutput()), cleared);
  }
  for (let length = 0; length < 5; length++) {
    const output = Array(length).fill(poison);
    assert.deepEqual(cpuDrawGateOracle(params, admitted, output), output);
  }
  assert.deepEqual(cpuDrawGateOracle(params, [...admitted, poison], Array(5).fill(poison)), [6, 1, 0, 0, 0]);
});

test('CPU oracle rejects omitted pack/finalize, incomplete/overprocessed and stale epochs', () => {
  for (const record of [[7, 1, 0, 0], [7, 1, 0, 65], [7, 0, 0, 0],
    [7, 0, 0, 64], [7, 0, 0, 66], [6, 0, 0, 65], [8, 0, 0, 65]]) {
    assert.deepEqual(cpuDrawGateOracle(params, record, poisonedOutput()), cleared);
  }
});

test('CPU oracle rejects every poisoned admission word and nonzero status/invalid', () => {
  for (let word = 0; word < 4; word++) {
    const record = [...admitted];
    record[word] = poison;
    assert.deepEqual(cpuDrawGateOracle(params, record, poisonedOutput()), cleared);
  }
  for (const word of [1, 2]) {
    for (const value of [1, 2, 0xffffffff]) {
      const record = [...admitted];
      record[word] = value;
      assert.deepEqual(cpuDrawGateOracle(params, record, poisonedOutput()), cleared);
    }
  }
});

test('CPU oracle only global invocation zero writes and reuse revokes previous success', () => {
  for (const invocation of [[1, 0, 0], [64, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    assert.deepEqual(cpuDrawGateOracle(params, admitted, poisonedOutput(), invocation), poisonedOutput());
  }
  const valid = cpuDrawGateOracle(params, admitted, poisonedOutput());
  assert.deepEqual(cpuDrawGateOracle(params, [7, 1, 0, 65], valid), cleared);
});

test('WGSL source ABI: exact three bindings and single-invocation workgroup64 entry (not compilation)', () => {
  assert.equal((source.match(/@binding\(/g) ?? []).length, 3);
  assert.match(source, /@group\(0\) @binding\(0\) var<uniform> drawGateParams: vec4u;/);
  assert.match(source, /@group\(0\) @binding\(1\) var<storage, read> admission: array<u32>;/);
  assert.match(source, /@group\(0\) @binding\(2\) var<storage, read_write> drawIndexedIndirect: array<u32>;/);
  assert.match(source, /@compute @workgroup_size\(64\)\s+fn characterGeometryDrawGate\(@builtin\(global_invocation_id\) gid: vec3u\)/);
  assert.match(source, /if \(any\(gid != vec3u\(0u\)\)\) \{ return; \}/);
});

test('WGSL source fail-closed ordering and complete predicates (not GPU validation)', () => {
  const invocationGuard = source.indexOf('if (any(gid');
  const outputGuard = source.indexOf('if (arrayLength(&drawIndexedIndirect) < 5u)');
  const admissionGuard = source.indexOf('if (arrayLength(&admission) < 4u)');
  assert.ok(invocationGuard < outputGuard && outputGuard < admissionGuard);
  for (let word = 0; word < 5; word++) {
    const clear = source.indexOf(`drawIndexedIndirect[${word}] = 0u;`);
    assert.ok(clear > outputGuard && clear < admissionGuard);
  }
  for (const predicate of ['drawGateParams.w != 0u', 'currentEpoch < 1u || currentEpoch > 0xffffffu',
    'vertexCount < 1u || vertexCount > 131072u', 'indexCount == 0u || indexCount % 3u != 0u',
    'admission[0] != currentEpoch', 'admission[1] != 0u', 'admission[2] != 0u', 'admission[3] != vertexCount']) {
    assert.ok(source.indexOf(predicate) > admissionGuard, predicate);
  }
  assert.match(source, /let indexCount = drawGateParams.x;\s+let vertexCount = drawGateParams.y;\s+let currentEpoch = drawGateParams.z;/);
  assert.match(source, /drawIndexedIndirect\[0\] = indexCount;\s+drawIndexedIndirect\[1\] = 1u;\s*\}/);
  assert.equal((source.match(/drawIndexedIndirect\[\d\] =/g) ?? []).length, 7);
});

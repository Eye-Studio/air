import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { instrumentTerrainDdaTrace } from '../tools/terrain-dda-trace.mjs';
import { buildTerrainTriangleBvhFixture } from '../tools/terrain-triangle-bvh-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, builder } = await loadRayTransport('specular');
const raw = ray.createRayIntersectionsWGSL();
const original = builder.functionRange(raw, 'intersectTerrainPatchLocalAt').text;
const result = instrumentTerrainDdaTrace(original);
const strip = text => text.replace(/\/\*terrainDdaTrace:start\*\/[\s\S]*?\/\*terrainDdaTrace:end\*\//g, '');

test('stripping diagnostic insertions restores canonical source byte-for-byte', () => {
  assert.equal(strip(result.text), original);
  assert.equal((result.text.match(/terrainDdaTraceStep\(/g) || []).length, 1);
  for (const name of ['terrainIntersectTriangle', 'terrainTriangleNormalLocal', 'clipTerrainRayAabb']) {
    assert.equal((result.text.match(new RegExp(name + '\\(', 'g')) || []).length,
      (original.match(new RegExp(name + '\\(', 'g')) || []).length);
  }
  assert.match(result.text, /bestT = t0;\/\*terrainDdaTrace:start\*\/\s*terrainDdaTraceWinner = u32\(2 \* \(j \* cells \+ i\)\)/);
  assert.match(result.text, /bestT = t1;\/\*terrainDdaTrace:start\*\/\s*terrainDdaTraceWinner = u32\(2 \* \(j \* cells \+ i\) \+ 1\)/);
  assert.ok(result.text.indexOf('terrainDdaTraceStep(') > result.text.indexOf('let tCross ='));
});

test('drift, appended functions, double application and wrong inputs reject', () => {
  for (const bad of [null, '', {}, original + '\nfn extra() {}', original + '\n',
    original.replace('t0 < bestT', 't0 <= bestT'), original.replace('1.0e-12', '1.0e-10'), result.text]) {
    assert.throws(() => instrumentTerrainDdaTrace(bad));
  }
  const source = readFileSync(new URL('../tools/terrain-dda-trace.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

test('layout exposes reset, exact word ownership, step count, bounded writes and all stop reasons', () => {
  assert.equal(result.layout.rowsPerStep, 3);
  assert.equal(result.layout.countUnit, 'steps');
  assert.equal(result.layout.marker, 0xdda01234);
  assert.deepEqual(Object.values(result.layout.stopReasons), [0, 1, 2, 3, 4]);
  assert.ok(Object.isFrozen(result.layout) && Object.isFrozen(result.layout.rows));
  assert.match(result.globals, /terrainDdaTraceRayIndex >= size \/ TERRAIN_DDA_TRACE_ROWS_PER_RAY/);
  assert.match(result.globals, /index >= TERRAIN_DDA_TRACE_ROWS_PER_RAY \/ 3u/);
  assert.match(result.globals, /terrainDdaTraceCount \+= 1u/);
  assert.match(result.globals, /terrainDdaTraceOverflow = 1u/);
  assert.match(result.globals, /flags.z = terrainDdaTraceOverflow/);
  for (const reason of [1, 2, 3, 4]) assert.ok(result.text.includes(`terrainDdaTraceStop(${reason}u)`));
  // Independent host addressing oracle including partial tails and invalid slots.
  for (const rows of [0, 1, 2, 3, 4, 216]) for (const size of [0, 2, 3, 432]) {
    for (const rayIndex of [0, 1, 0xffffffff]) for (const step of [0, 1, 71, 72]) {
      const valid = rows >= 3 && rows <= size && rayIndex < Math.floor(size / rows)
        && step < Math.floor(rows / 3);
      if (valid) {
        const at = rayIndex * rows + step * 3;
        assert.ok(at >= 0 && at + 2 < size && at + 2 < (rayIndex + 1) * rows);
      }
    }
  }
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates instrumented canonical DDA with fixture declarations', { skip: !validator }, () => {
  const fixture = buildTerrainTriangleBvhFixture();
  const reference = fixture.sources.reference;
  const selected = builder.functionRange(reference, 'intersectTerrainPatchLocalAt').text;
  assert.equal(selected, original);
  const input = `const TERRAIN_DDA_TRACE_ROWS_PER_RAY: u32 = 216u;\n`
    + '@group(0) @binding(4) var<storage,read_write> terrainDdaTrace:array<vec4u>;\n'
    + result.globals + reference.replace(original, result.text).replace('  let value = intersectTerrainPatchLocalAt(',
      `  ${result.layout.reset.replace('rayIndex', 'id.x')}\n  let value = intersectTerrainPatchLocalAt(`);
  const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(validation.error);
  assert.equal(validation.status, 0, validation.stdout + validation.stderr);
});

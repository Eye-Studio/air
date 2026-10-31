import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTerrainBvhBoundaryFixture } from '../tools/terrain-bvh-boundary-fixture.mjs';

test('boundary fixture retains untouched DDA control, trace and accepted-neighbor enumeration', () => {
  const f = buildTerrainBvhBoundaryFixture();
  assert.equal(f.rayCount, 198);
  assert.equal(f.rays.length, 198 * 8);
  assert.equal(f.originalIndices[0], 4096);
  assert.equal(f.traceRowsPerRay, f.maxSteps * 3);
  assert.equal(f.traceLayout.marker, 0xdda01234);
  assert.match(f.source, /fn boundaryUninstrumentedDda\(/);
  assert.match(f.source, /bitcast<vec4u>\(original\) == bitcast<vec4u>\(reference\)/);
  assert.match(f.source, /boundaryTriangleBarycentrics\(/);
  assert.match(f.source, /terrainDdaTraceOverflow/);
  assert.match(f.scope, /Not resident terrain/);
});
const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('Naga validates bounded boundary diagnostics with unchanged predicate and DDA oracle', { skip: !validator }, () => {
  const result = spawnSync(validator, [], { input: buildTerrainBvhBoundaryFixture().source,
    encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

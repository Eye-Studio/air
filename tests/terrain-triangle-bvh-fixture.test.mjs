import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildTerrainTriangleBvhFixture } from '../tools/terrain-triangle-bvh-fixture.mjs';

test('fixture preserves canonical DDA and labels authored workload scope', () => {
  const f = buildTerrainTriangleBvhFixture({ cells: 8 });
  assert.equal(f.rays.length, f.rayCount * 8);
  assert.equal(f.packet.triangleCount, 128);
  assert.equal(f.packet.bytes, f.bvh.length * 4);
  assert.match(f.scope, /NOT actual resident/);
  assert.match(f.sources.reference, /intersectTerrainPatchLocalAt\(/);
  assert.match(f.sources.candidate, /terrainTriangleBvhQuery\(/);
  assert.doesNotMatch(f.sources.candidate, /intersectTerrainPatchLocalAt\(/);
  assert.equal(f.hashes.candidate.length, 64);
  assert.throws(() => buildTerrainTriangleBvhFixture({ cells: 512 }), /Bounded/);
});
const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('Naga validates DDA, BVH and independent full-scan fixture pipelines', { skip: !validator }, () => {
  for (const source of Object.values(buildTerrainTriangleBvhFixture().sources)) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

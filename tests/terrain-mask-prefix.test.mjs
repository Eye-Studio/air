import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyTerrainMaskPrefix, createTerrainMaskPrefixWGSL } from '../shaders/webgpu/terrain-mask-prefix.mjs';

const { builder, ray, manifest } = await loadRayTransport('specular');
const range = builder.functionRange;
const canonical = ray.createRayIntersectionsWGSL({ worldGeometry: true, globalRelief: true });
const candidate = applyTerrainMaskPrefix(canonical, range);

test('prefix proof moves the same local query but does not clip/change the global solver or masks', () => {
  for (const name of ['intersectGravityBodyHit', 'intersectGravityBodyDistanceHit']) {
    const before = range(canonical, name).text, after = range(candidate, name).text;
    assert.ok(after.indexOf('let terrain = intersectTerrainPatch') < after.indexOf('let usesGlobalRelief'));
    assert.equal([...after.matchAll(/let terrain = intersectTerrainPatch/g)].length, 1);
    assert.match(after, /terrain.x > terrainMinT && terrainPrefixMasked\(ro, rd, terrain.x\)/);
    assert.match(after, /out.t = terrain.x; out.isTerrain = 1.0; out.normal = terrain.yzw;/);
    const originalQuery = before.match(/let relief = [^;]+;/)[0];
    assert.ok(after.includes(originalQuery)); assert.match(originalQuery, /0\.01, 1\.0e12/);
    assert.equal(after.slice(after.indexOf('  var sphereT')), before.slice(before.indexOf('  var sphereT')).replace(
      '  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);', ''));
  }
  for (const name of ['gravityBodySphereRootMasked', 'terrainInsideFootprintXZAt', 'intersectGlobalReliefDistance', 'globalReliefNormal']) {
    assert.equal(range(candidate, name).text, range(canonical, name).text);
  }
});

test('proof is one complete convex patch, strict interior, positive hemisphere, finite values and full payload', () => {
  const proof = createTerrainMaskPrefixWGSL();
  assert.match(proof, /!terrainPatchPayloadOkAt\(base\)/);
  assert.match(proof, /min\(a.x, b.x\) > limits.x \+ errorX/);
  assert.match(proof, /max\(a.z, b.z\) < limits.w - errorZ/);
  assert.match(proof, /min\(dot\(q0, up\), dot\(q1, up\)\) > hemiError/);
  assert.match(proof, /0x7f800000u/); assert.match(proof, /1\.0e15/);
  assert.match(proof, /terrainPrefixMaskedAt\(base, ro, rd, end\)/);
  assert.doesNotMatch(proof, /previous|cameraHeight|intersectGlobalReliefDistance/);
});

test('unknown source drift, duplicate application and malformed function ranges reject', () => {
  assert.throws(() => applyTerrainMaskPrefix(candidate, range), /Fresh canonical/);
  assert.throws(() => applyTerrainMaskPrefix(canonical.replaceAll('1.0e12);', '100.0);'), range), /ownership drift/);
  assert.throws(() => applyTerrainMaskPrefix(canonical, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  assert.throws(() => applyTerrainMaskPrefix(canonical, range, { names: ['traceScene'] }), /Explicit body/);
});

const fallback = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('complete production Expand/Solar modules validate with candidate prefix proof', { skip: !validator }, () => {
  let count = 0;
  for (const primaryWater of [false, true]) {
    const graph = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true,
      globalRelief: true, primaryWater, cloudTransport: false });
    for (const file of ['specular-expand.wgsl', 'specular-solar-lighting.wgsl']) {
      const source = graph.files[file], names = ['intersectGravityBodyHit', 'intersectGravityBodyDistanceHit'].filter(name => source.includes('fn ' + name + '('));
      const code = applyTerrainMaskPrefix(source, range, { names });
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr); count++;
    }
  }
  assert.equal(count, 4);
});

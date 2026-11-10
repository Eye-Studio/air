import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useSolarShellDemand } from '../tools/candidates/solar-shell-demand.mjs';

const h = await loadRayTransport('specular');
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
  primaryWater: false, cloudTransport: false, reliefSourceCapability: 'single-point-v3',
  pointSampleFusion: true, reliefDirectionalBounds: true, solarParentDirectionalBounds: true };
const source = h.manifest.buildSpecularTransportWGSL(ray, params).files['specular-solar-lighting.wgsl'];
const range = h.builder.functionRange;

test('prefix only redirects actual solar call; canonical body and terrain solvers remain exact', () => {
  const after = useSolarShellDemand(source, range);
  const helper = range(after, 'solarShellBodyDistance');
  const originalCall = 'intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)';
  const restored = (after.slice(0, helper.start) + after.slice(helper.end)).trimEnd()
    .replace('solarShellBodyDistance(pos + up * SURFACE_RAY_BIAS, sunDir)', originalCall);
  assert.equal(restored, source.trimEnd());
  for (const name of ['intersectGravityBody', 'intersectGravityBodyDistanceHit', 'intersectGlobalReliefDistance',
    'intersectTerrainPatch', 'terrainExplicitRayMinT']) assert.equal(range(after, name).text, range(source, name).text);
  assert.match(helper.text, /sphere\.x <= 0\.01 && sphere\.y <= 0\.01 && outer\.y < 0\.01/);
  assert.match(helper.text, /intersectTerrainPatch\(ro, rd, minT, 1\.0e12\)/);
  assert.match(helper.text, /select\(-1\.0, terrain\.x, terrain\.x > minT\)/);
  assert.match(helper.text, /return intersectGravityBody\(ro, rd\);/);
  assert.doesNotMatch(helper.text, /globalReliefField|globalReliefEnabled|normalize/);
  assert.deepEqual(after.match(/@group\([^\n]+/g), source.match(/@group\([^\n]+/g));
});

test('global clipping prefix is valid by identical interval conditions, not height-envelope assumptions', () => {
  const distance = range(source, 'intersectGlobalReliefDistance').text;
  assert.match(distance, /let maxH = globalRelief\[5\];/);
  assert.match(distance, /intersectGravityBodyShellRange\(ro, rd, R \+ maxH\)/);
  assert.match(distance, /var tEnter = max\(minT, shell\.x\);/);
  assert.match(distance, /let tExit = min\(maxT, shell\.y\);/);
  assert.match(distance, /if \(!\(tEnter <= tExit\)\) \{ return miss; \}/);
  const body = range(source, 'intersectGravityBodyDistanceHit').text;
  assert.match(body, /intersectGlobalReliefDistance\(ro, rd, 0\.01, 1\.0e12\)/);
  for (const far of [-Infinity, -1e12, -1, 0, .009999]) {
    for (const near of [-Infinity, -100, 0, 1, 1e12, NaN]) assert.equal(Math.max(.01, near) <= Math.min(1e12, far), false);
  }
  assert.equal(NaN < .01, false); assert.equal(NaN <= .01, false);
});

test('unsupported callers, binding absence and repeated application reject', () => {
  assert.throws(() => useSolarShellDemand(null, range), /required/);
  assert.throws(() => useSolarShellDemand(source, null), /required/);
  assert.throws(() => useSolarShellDemand(useSolarShellDemand(source, range), range), /Unmodified/);
  assert.throws(() => useSolarShellDemand(source.replace('let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);',
    'let blocked = intersectGravityBody(pos, sunDir);'), range), /caller changed/);
  assert.throws(() => useSolarShellDemand(source.replace('var<storage, read> globalRelief: array<f32>;',
    'var<storage, read> other: array<f32>;'), range), /binding required/);
});

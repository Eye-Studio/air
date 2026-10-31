import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyOrbitalNearestSlabGraph, applyOrbitalNearestSlabSource,
  ORBITAL_NEAREST_SLAB_WGSL } from '../tools/candidates/orbital-nearest-slab.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const source = graph.files['specular-expand.wgsl'];
const range = builder.functionRange;
const candidate = applyOrbitalNearestSlabGraph(graph, range);
const output = candidate.files['specular-expand.wgsl'];

test('only one outer orbital guard changes; all original functions/bodyDistance remain exact', () => {
  assert.equal(candidate.manifest, graph.manifest);
  for (const [name, text] of Object.entries(graph.files)) {
    if (name !== 'specular-expand.wgsl') assert.equal(candidate.files[name], text);
  }
  const repaired = output.slice(ORBITAL_NEAREST_SLAB_WGSL.length).replace(
    ' && !orbitalNearestSlabExcluded(ro, rd, hit.t)', '');
  assert.equal(repaired, source);
  assert.match(range(output, 'traceOpaqueSceneResult').text, /return SceneTraceResult\(hit, tBody\)/);
  for (const name of ['intersectOrbitalTorus', 'orbitalIntervalHit', 'intersectOrbitalHoops',
    'intersectOrbitalRib', 'intersectGravityBodyHit', 'intersectGlobalReliefDistance']) {
    assert.equal(range(output, name).text, range(source, name).text);
  }
  assert.match(ORBITAL_NEAREST_SLAB_WGSL, /orbitalLocalPoint\(ro\)/);
  assert.match(ORBITAL_NEAREST_SLAB_WGSL, /orbitalLocalDirection\(rd\)/);
  assert.doesNotMatch(ORBITAL_NEAREST_SLAB_WGSL, /orbitalProfile|sqrt|normalize|\.xz/);
});

test('strict pins, ranges, graph domain, duplicate functions and double application fail closed', () => {
  for (const name of ['traceOpaqueSceneResult', 'intersectOrbitalTorus', 'orbitalIntervalHit',
    'orbitalCylinderRange', 'intersectOrbitalHoops', 'intersectOrbitalRib',
    'orbitalLocalPoint', 'orbitalLocalDirection', 'orbitalRingTubeRadius']) {
    const old = range(source, name).text;
    assert.throws(() => applyOrbitalNearestSlabSource(source.replace(old, old.replace('{', '{\n// drift')), range), /source drift/);
  }
  assert.throws(() => applyOrbitalNearestSlabSource(output, range), /Unmodified/);
  assert.throws(() => applyOrbitalNearestSlabSource(source + '\n' + range(source, 'orbitalLocalPoint').text, range));
  assert.throws(() => applyOrbitalNearestSlabSource(source, () => ({ start: -1, end: 2, text: '' })), /range drift/);
  for (const wrong of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyOrbitalNearestSlabGraph(wrong, range), /SpecularExpand/);
  }
  const module = readFileSync(new URL('../tools/candidates/orbital-nearest-slab.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

const f = Math.fround;
// Explicit separate-f32 model of the candidate, not a WGSL execution oracle.
function excluded(y, dy, t, radius = 125) {
  [y, dy, t, radius] = [y, dy, t, radius].map(f);
  if (!(t > 0 && t <= 1e6 && Math.abs(y) <= 1e9 && Math.abs(dy) <= 1e4
    && radius > 0 && radius < f(3.402823e38))) return false;
  const reach = f(Math.abs(dy) * t);
  const margin = f(1 + f(f(16 * 2 ** -23) * Math.max(Math.abs(y), f(Math.abs(reach) + radius), 1)));
  return Math.abs(y) > f(f(radius + reach) + margin);
}

test('inside, boundary, nonunit, uncertainty and poison fallbacks', () => {
  for (const y of [-125, -0, 0, 125, 126]) assert.equal(excluded(y, 0, 1), false);
  assert.equal(excluded(130, -2, 3), false);
  assert.equal(excluded(1000, -2, 3), true);
  assert.equal(excluded(-1000, 2, 3), true);
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(excluded(value, 1, 1), false);
    assert.equal(excluded(1000, value, 1), false);
    assert.equal(excluded(1000, 1, value), false);
    assert.equal(excluded(1000, 1, 1, value), false);
  }
  for (const t of [-1, 0, 1000001]) assert.equal(excluded(1000, 0, t), false);
  assert.equal(excluded(1e10, 0, 1), false);
  assert.equal(excluded(1000, 10001, 1), false);
  assert.equal(excluded(1000, 0, 1, 0), false);
});

test('seeded f32/double slab witnesses include rebases, thin boundaries and arbitrary direction scale', () => {
  let seed = 0x3848eabc, rejected = 0, admitted = 0;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 30000; i++) {
    const t = f(10 ** (-3 + random() * 9));
    const dy = f((random() * 2 - 1) * 10 ** (-8 + random() * 12));
    const cameraY = f((random() * 2 - 1) * 1e8);
    const worldY = f(cameraY + (random() * 2 - 1) * 1e5);
    const frameY = f((random() * 2 - 1) * 1e5);
    const y = i % 2 ? f(f(worldY - cameraY) + frameY)
      : f((random() < 0.5 ? -1 : 1) * (125 + Math.abs(dy) * t + (random() - 0.5) * 20));
    if (!excluded(y, dy, t)) { admitted++; continue; }
    rejected++;
    const end = y + dy * t;
    assert.ok(Math.min(y, end) > 125 || Math.max(y, end) < -125);
    for (const alpha of [0, 0.1, 0.5, 0.9, 1]) {
      const evaluated = f(y + f(dy * f(t * alpha)));
      assert.ok(Math.abs(evaluated) > 125);
    }
  }
  assert.ok(rejected > 1000 && admitted > 1000);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates dry/wet clear/cloud Expand candidates', { skip: !validator }, () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const g = manifest.buildSpecularTransportWGSL(ray, { ...params, primaryWater, cloudTransport });
    const input = applyOrbitalNearestSlabGraph(g, range).files['specular-expand.wgsl'];
    const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

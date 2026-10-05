import test from 'node:test';
import assert from 'node:assert/strict';
import { createFilmRoutingSpec, filmRoutingLayout, packFilmRoutingParameters,
  routeLiquidFilmReference, createGlassFilmRoutingSpec } from '../engine/water/liquid-film-routing.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';

const spec = createFilmRoutingSpec({ floorY: -.01, radiusM: .0036,
  contactToleranceM: .00008, footprintM: .016, vesselRadiusM: .13,
  maxVerticalSpeedMps: .04, volumeM3: .008 ** 3 });
const pose = Float32Array.of(0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0);
const y = Math.fround(spec.floorY + spec.radiusM);
const particles = (...records) => Float32Array.from(records.flatMap(p => [...p, 1]));
const velocities = n => new Float32Array(4 * n);

test('scene authoring bounds complete vessel from its actual bottom-origin dimensions', () => {
  const scene = createGlassLiquidScene(), derived = createGlassFilmRoutingSpec(scene);
  assert.ok(derived.vesselRadiusM >= Math.hypot(scene.vessel.outerRadius, scene.vessel.height));
  assert.equal(derived.radiusM, Math.fround(scene.radius));
  assert.equal(derived.volumeM3, Math.fround(scene.surface.particleVolume));
  assert.throws(() => createGlassFilmRoutingSpec({ ...scene, density: { ...scene.density, mass: scene.density.mass * 2 } }), /volume\/mass/);
});

test('routing48 and partition publication have explicit counts/offsets', () => {
  assert.equal(packFilmRoutingParameters(3, 8, spec).byteLength, 48);
  assert.deepEqual(filmRoutingLayout(8), { capacity: 8, header: 0, bulkIds: 4,
    filmIds: 12, bulkPositions: 20, filmDeposits: 52, words: 84, bytes: 336 });
  assert.throws(() => packFilmRoutingParameters(9, 8, spec));
  assert.throws(() => createFilmRoutingSpec({ ...spec, contactToleranceM: spec.radiusM }));
  assert.throws(() => createFilmRoutingSpec({ ...spec, floorY: 4096 }));
});

test('every original identity and volume belongs to exactly one compact output', () => {
  const p = particles([0, .05, 0], [.2, y, 0], [.4, y, 0], [.2, .1, 0]);
  const before = new Uint32Array(p.buffer).slice();
  const r = routeLiquidFilmReference(p, velocities(4), pose, spec, 8);
  assert.deepEqual([...r.words.slice(0, 4)], [1, 4, 2, 2]);
  assert.deepEqual([...r.words.slice(r.layout.bulkIds, r.layout.bulkIds + 2)], [0, 3]);
  assert.deepEqual([...r.words.slice(r.layout.filmIds, r.layout.filmIds + 2)], [1, 2]);
  assert.equal(r.filmVolumeM3 + r.bulkCount * spec.volumeM3, r.volumeM3);
  assert.deepEqual(new Uint32Array(p.buffer), before);
  const f = new Float32Array(r.words.buffer);
  assert.deepEqual([...f.slice(r.layout.filmDeposits, r.layout.filmDeposits + 4)],
    [p[4], p[6], spec.volumeM3, 0]);
  assert.ok(f.slice(r.layout.filmDeposits + 8).every(x => x === 0));
});

test('glass proximity, airborne water and uncertain grounding stay bulk', () => {
  const p = particles([.05, y, 0], [.2, y + spec.contactToleranceM, 0], [.2, y, 0]);
  const v = velocities(3); v[9] = spec.maxVerticalSpeedMps;
  const r = routeLiquidFilmReference(p, v, pose, spec);
  assert.equal(r.filmCount, 0); assert.equal(r.bulkCount, 3);
});

test('entire footprint and its uncertainty band must clear the vessel projection', () => {
  const edge = spec.vesselRadiusM + spec.footprintM;
  const p = particles([spec.vesselRadiusM + .005, y, 0], [edge, y, 0],
    [edge + 2e-7, y, 0], [edge + .001, y, 0]);
  const r = routeLiquidFilmReference(p, velocities(4), pose, spec);
  assert.equal(r.filmCount, 1);
  assert.equal(r.words[r.layout.filmIds], 3);
});

test('maximum mixed partition preserves all8192 identities, counts and zero tails', () => {
  const p = new Float32Array(8192 * 4), v = velocities(8192);
  for (let i = 0; i < 8192; i++) p.set([.2, i % 2 ? .1 : y, 0, 1], 4 * i);
  const r = routeLiquidFilmReference(p, v, pose, spec);
  assert.equal(r.filmCount, 4096); assert.equal(r.bulkCount, 4096);
  const ids = [...r.words.slice(r.layout.bulkIds, r.layout.bulkIds + r.bulkCount),
    ...r.words.slice(r.layout.filmIds, r.layout.filmIds + r.filmCount)];
  assert.equal(new Set(ids).size, 8192);
  assert.deepEqual(ids.toSorted((a, b) => a - b), Array.from({ length: 8192 }, (_, i) => i));
  assert.equal(r.filmVolumeM3 + r.bulkCount * spec.volumeM3, r.volumeM3);
  assert.ok(r.words.slice(r.layout.bulkIds + r.bulkCount, r.layout.filmIds).every(x => x === 0));
  assert.ok(r.words.slice(r.layout.filmIds + r.filmCount, r.layout.bulkPositions).every(x => x === 0));
  assert.ok(r.words.slice(r.layout.bulkPositions + r.bulkCount * 4, r.layout.filmDeposits).every(x => x === 0));
  assert.ok(r.words.slice(r.layout.filmDeposits + r.filmCount * 4).every(x => x === 0));
  assert.throws(() => filmRoutingLayout(8193));
});

test('frozen moved/rotated vessel exclusion encloses its complete shape', () => {
  const p = particles([.2, y, 0]);
  const moved = pose.slice(); moved[0] = .2;
  moved[6] = Math.fround(Math.SQRT1_2); moved[7] = Math.fround(Math.SQRT1_2);
  assert.equal(routeLiquidFilmReference(p, velocities(1), moved, spec).filmCount, 0);
  assert.equal(routeLiquidFilmReference(p, velocities(1), pose, spec).filmCount, 1);
});

test('empty partition and invalid records fail explicitly without mutating inputs', () => {
  const empty = routeLiquidFilmReference(new Float32Array(), new Float32Array(), pose, spec, 1);
  assert.deepEqual([...empty.words.slice(0, 4)], [1, 0, 0, 0]);
  const p = particles([.2, y, 0]), v = velocities(1);
  for (const x of [NaN, Infinity, 4097]) {
    const malformed = p.slice(); malformed[0] = x;
    assert.throws(() => routeLiquidFilmReference(malformed, v, pose, spec));
  }
  v[3] = 1; assert.throws(() => routeLiquidFilmReference(p, v, pose, spec));
});

test('precision-unsafe film coordinates remain bulk rather than losing assigned volume', () => {
  const narrow = createFilmRoutingSpec({ ...spec, footprintM: .004 });
  const p = particles([4096, y, 0]);
  const r = routeLiquidFilmReference(p, velocities(1), pose, narrow);
  assert.equal(r.bulkCount, 1); assert.equal(r.filmCount, 0);
  assert.equal(r.volumeM3, narrow.volumeM3);
});

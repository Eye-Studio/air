import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointPolynomialFixture } from './helpers/point-polynomial-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';

function adjacent(value, direction) {
  if (value === 0) return direction * Number.MIN_VALUE;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  view.setBigUint64(0, bits + ((value > 0) === (direction > 0) ? 1n : -1n));
  return view.getFloat64(0);
}

// Deliberately enumerate every node, with no inverse-coordinate index bounds.
// Global dimensions belong to the shared synthetic fixture, not getKnots().
function fullEnumeration(rectangle, fixture, includePoint = true) {
  const r = rectangle, longitude = new Set([r.west, r.east]), latitude = new Set([r.south, r.north]);
  const add = (set, value, lo, hi) => { if (value >= lo && value <= hi) set.add(value); };
  for (let i = -24; i < 36; i++) add(longitude, -180 + (i + .5) * 30, r.west, r.east);
  for (let i = 0; i < 6; i++) add(latitude, 90 - (i + .5) * 30, r.south, r.north);
  if (includePoint) {
    const { origin, step, width, height } = fixture.metadata;
    const south = origin[1] + step[1] * (height - 1);
    const blend = fixture.field.blendCells;
    // Preserve the old support-cycle policy; only node enumeration is the oracle.
    const first = Math.ceil((r.west - origin[0] - step[0] * (width - 1)) / 360);
    const last = Math.floor((r.east - origin[0]) / 360);
    if (r.north >= south && r.south <= origin[1] && first <= last) {
      for (let cycle = first; cycle <= last; cycle++) {
        for (let i = 0; i < width; i++)
          add(longitude, origin[0] + step[0] * i + cycle * 360, r.west, r.east);
        for (const i of [blend, width - 1 - blend])
          add(longitude, origin[0] + step[0] * i + cycle * 360, r.west, r.east);
      }
      for (let i = 0; i < height; i++) add(latitude, origin[1] + step[1] * i, r.south, r.north);
      for (const i of [blend, height - 1 - blend])
        add(latitude, origin[1] + step[1] * i, r.south, r.north);
    }
  }
  return { longitude: [...longitude].sort((a, b) => a - b), latitude: [...latitude].sort((a, b) => a - b) };
}

function around(value, span) {
  const before = adjacent(value, -1), after = adjacent(value, 1);
  return [[before, value], [value, after], [before, after],
    [value - span, value], [value, value + span], [value - span, value + span]];
}

test('indexed point knots exactly match full enumeration at nodes, fades, ULPs and wrapped support', () => {
  let checked = 0;
  for (const options of [
    { origin: [179.9, 40], step: .02 },
    { origin: [-179.98, -20], step: .001 },
    { origin: [0, 0], step: 1 / 3600 },
  ]) for (const blendCells of [2, 2.5]) {
    const fixture = createPointPolynomialFixture({ ...options, blendCells, heightScale: .001 });
    const source = preparePolynomialReliefSource({ snapshot: fixture.snapshot, generation: 'knot-index' });
    const { origin, step } = fixture.metadata;
    const indices = [...Array.from({ length: 9 }, (_, i) => i), blendCells, 8 - blendCells];
    for (const cycle of [-1, 0, 1]) {
      const centerLongitude = origin[0] + step[0] * 4 + cycle * 360;
      if (Math.abs(centerLongitude) > 539) continue;
      for (const i of indices) {
        const longitude = origin[0] + step[0] * i + cycle * 360;
        const latitude = origin[1] + step[1] * i;
        for (const [west, east] of around(longitude, step[0] * .6)) {
          const r = { west, east, south: origin[1] + step[1] * 6.2, north: origin[1] + step[1] * 1.8 };
          assert.deepEqual(source.getKnots(r), fullEnumeration(r, fixture), JSON.stringify({ options, blendCells, r }));
          checked++;
        }
        for (const [south, north] of around(latitude, -step[1] * .6)) {
          const r = { west: centerLongitude - step[0] * 2.2, east: centerLongitude + step[0] * 2.2, south, north };
          assert.deepEqual(source.getKnots(r), fullEnumeration(r, fixture), JSON.stringify({ options, blendCells, r }));
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 1848);
});

test('global-only indexed knots and point-source outside regions match full enumeration exactly', () => {
  const fixture = createPointPolynomialFixture();
  const globalSnapshot = { ...fixture.snapshot, source: fixture.snapshot.source.parent };
  const global = preparePolynomialReliefSource({ snapshot: globalSnapshot, generation: 'global-knots' });
  const point = preparePolynomialReliefSource({ snapshot: fixture.snapshot, generation: 'outside-knots' });
  let checked = 0;
  for (const cycle of [-1, 0, 1]) for (let i = 0; i < 12; i++) {
    const longitude = -180 + (i + .5) * 30 + cycle * 360;
    for (const [west, east] of around(longitude, .01)) {
      const r = { west, east, south: -1, north: 1 };
      for (const source of [global, point]) assert.deepEqual(source.getKnots(r), fullEnumeration(r, fixture, false));
      checked++;
    }
  }
  for (let i = 0; i < 6; i++) for (const [south, north] of around(90 - (i + .5) * 30, .01)) {
    const r = { west: 10, east: 10.01, south, north };
    for (const source of [global, point]) assert.deepEqual(source.getKnots(r), fullEnumeration(r, fixture, false));
    checked++;
  }
  assert.equal(checked, 252);
});

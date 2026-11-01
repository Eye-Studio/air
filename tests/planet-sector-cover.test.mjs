import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetSectorCover, queryPlanetSectorCover } from '../engine/terrain/planet-sector-cover.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { cubePoint } from '../engine/geometry/cube-sphere.mjs';
const radius = 6371000;
function packet() { return decodeGlobalRelief(encodeGlobalRelief(64, 32, new Float32Array(64 * 32))).gpuPacket(radius); }
const point = a => ({ x: a[0], y: a[1], z: a[2] });

test('complete refined curved hierarchy keeps the formerly21km-deep face on the actual sphere', () => {
  const cover = createPlanetSectorCover({ packet: packet(), radius, generation: 'curved-flat',
    refine: [{ face: 'pz', level: 16, x: 32768, y: 32768 }] });
  assert.equal(cover.sectors.length, 189); assert.equal(cover.gpuAdmitted, false);
  assert.equal(cover.nodes[0].escape, cover.nodes.length);
  const lat = -2.3777278055135604 * Math.PI / 180, lon = 177.62022210589387 * Math.PI / 180;
  const d = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  const result = queryPlanetSectorCover(cover, { origin: point(d.map(v => v * (radius + 1000))), direction: point(d.map(v => -v)) });
  assert.ok(result.candidates.some(candidate => candidate.intervals.some(([lo, hi]) => lo <= 1000 && hi >= 1000)));
  assert.ok(result.visitedNodes < cover.nodes.length, 'hierarchy actually excludes unrelated branches');
});

test('source surface witnesses across every cube face survive indexed candidate traversal', () => {
  const cover = createPlanetSectorCover({ packet: packet(), radius, generation: 'curved-global',
    refine: [{ face: 'pz', level: 5, x: 16, y: 16 }, { face: 'ny', level: 4, x: 3, y: 12 }] });
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) for (let u = -1; u <= 1; u += .25) for (let v = -1; v <= 1; v += .25) {
    const raw = cubePoint(face, u, v), d = raw.map(value => value / Math.hypot(...raw));
    const result = queryPlanetSectorCover(cover, { origin: point(d.map(value => value * (radius + 100))), direction: point(d.map(value => -2 * value)), maxT: 200 });
    assert.ok(result.candidates.some(candidate => candidate.intervals.some(([lo, hi]) => lo <= 50 && hi >= 50)), `${face}/${u}/${v}`);
  }
});

test('hierarchy indices/escape and parent bounds are complete and immutable', () => {
  const cover = createPlanetSectorCover({ packet: packet(), radius, generation: 'hierarchy' });
  assert.ok(Object.isFrozen(cover)); assert.ok(Object.isFrozen(cover.nodes));
  const leaves = cover.nodes.filter(node => node.sectorIndex >= 0);
  assert.equal(leaves.length, cover.sectors.length);
  for (let i = 0; i < cover.nodes.length; i++) {
    const node = cover.nodes[i]; assert.ok(Object.isFrozen(node));
    assert.ok(node.escape > i && node.escape <= cover.nodes.length);
    if (node.sectorIndex >= 0) assert.equal(node.escape, i + 1);
    for (let child = i + 1; child < node.escape; child++) for (const axis of ['x', 'y', 'z']) {
      assert.ok(cover.nodes[child].bounds.min[axis] >= node.bounds.min[axis]);
      assert.ok(cover.nodes[child].bounds.max[axis] <= node.bounds.max[axis]);
    }
  }
  assert.throws(() => createPlanetSectorCover({ packet: packet(), radius, generation: 'budget', maxLeaves: 6,
    refine: [{ face: 'pz', level: 2, x: 1, y: 1 }] }), /budget/);
  assert.throws(() => queryPlanetSectorCover({ ...cover }, {}), /Owned/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { intersectSparseLiquidRay } from '../engine/water/sparse-liquid-ray-reference.mjs';

const f32 = Math.fround;

test('cancelled positive tangent terms remain unresolved rather than false hits', () => {
  const packed=pack({tiles:[{x:0,y:0,z:0,phi:(x,y,z)=>(x-.5)*(y-.5)+z}]});
  for(const options of [
    {origin:[0,0,f32(1e-20)]},
    {origin:[0,0,0],isoLevel:-(2**-100)},
  ]) {
    const hit=intersect(packed,{direction:[1,1,0],...options});
    assert.equal(hit.valid,false);
    assert.equal(hit.exhausted,false);
    assert.equal(hit.hit,false);
  }
});

test('unrepresentable cell travel cannot certify an empty interval', () => {
  for(const [pitch,origin,tMax] of [
    [2**-60,[-1,2**-62,2**-62],2],
    [1,[-1e16,.25,.25],1e16+4],
  ]) {
    const packed=pack({pitch,tiles:[{x:0,y:0,z:0,phi:x=>x-.5}]});
    const hit=intersect(packed,{origin,direction:[1,0,0],tMax});
    assert.equal(hit.valid,false);
    assert.equal(hit.hit,false);
  }
});

test('segment-local cubic preserves nearest roots after long ray travel', () => {
  const packed = pack({ tiles: [{ x: 0, y: 0, z: 0,
    phi: (x,y,z) => (x-.25)*(y-.5)*(z-.75) }] });
  const hit = intersect(packed, {origin:[-1e6,-1e6,-1e6],direction:[1,1,1],tMax:1000002});
  assert.equal(hit.valid,true);
  assert.equal(hit.hit,true);
  close(hit.t,1000000.25,1e-8);
});

test('strictly positive near-zero field proves miss instead of a tolerance hit', () => {
  const packed=pack({tiles:[{x:0,y:0,z:0,phi:x=>x+2**-48}]});
  const hit=intersect(packed,{origin:[0,.25,.25],direction:[1,0,0]});
  assert.equal(hit.valid,true);
  assert.equal(hit.hit,false);
});

test('tiny nonzero ray components reach a regular tangent and crossing', () => {
  const tangent=pack({tiles:[{x:0,y:0,z:0,phi:(x,y,z)=>(x-.5)*(y-.5)+(z-.5)}]});
  const speed=2**-40;
  const hit=intersect(tangent,{origin:[0,0,.5],direction:[speed,speed,0],tMax:2/speed});
  assert.equal(hit.hit,true);
  close(hit.t/(.5/speed),1,1e-12);
  const plane=pack({tiles:[{x:0,y:0,z:0,phi:x=>x-.0625}]});
  const crossing=intersect(plane,{origin:[-.125,-1,.25],direction:[2**-104,2**-101,0],tMax:2**104});
  assert.equal(crossing.hit,true);
  close(crossing.t/(.1875*2**104),1,1e-12);
});

test('normal validity is independent of non-SDF scalar amplitude', () => {
  const packed=pack({tiles:[{x:0,y:0,z:0,phi:x=>1e-13*(x-.5)}]});
  const hit=intersect(packed,{origin:[-1,.25,.25],direction:[1,0,0]});
  assert.equal(hit.hit,true);
  close(hit.t,1.5);
  hit.normal.forEach((v,k)=>close(v,[-1,0,0][k]));
});

function pack({
  tiles = [],
  pitch = 1,
  support = 1,
  radius = .5,
  tileCells = 2,
  tileCapacity,
  nodeCapacity,
  referenceCapacity,
  particleCount,
  expectedVisited,
  vessel = { pos: [0, 0, 0], quat: [0, 0, 0, 1], clock: [0, 0] },
} = {}) {
  const nodesPerTile = (tileCells + 1) ** 3;
  const tileCount = tiles.length;
  const nodeCount = tileCount * nodesPerTile;
  const tilesCap = tileCapacity ?? Math.max(1, tileCount);
  const nodesCap = nodeCapacity ?? Math.max(1, nodeCount);
  const words = new Uint32Array(32 + tilesCap * 4 + nodesCap * 4);
  const floats = new Float32Array(words.buffer);
  const i32 = new Int32Array(words.buffer);
  words[0] = 3;
  words[1] = tileCount;
  words[2] = nodeCount;
  words[3] = particleCount ?? (tileCount ? 1 : 0);
  floats[4] = f32(pitch);
  floats[5] = f32(support);
  words[6] = tileCells;
  words[7] = nodesCap;
  floats[8] = f32(radius);
  words[10] = tilesCap;
  words[11] = referenceCapacity ?? 2 ** Math.ceil(Math.log2(Math.max(1, tileCount)));
  words[12] = expectedVisited ?? tileCount * nodesPerTile;
  floats.set(vessel.pos, 16);
  floats[20] = vessel.quat[0]; floats[21] = vessel.quat[1]; floats[22] = vessel.quat[2]; floats[23] = vessel.quat[3];
  floats[24] = vessel.clock[0]; floats[25] = vessel.clock[1];
  const nodeBase = 32 + tilesCap * 4;
  tiles.forEach((tile, t) => {
    const base = 32 + t * 4;
    i32[base] = tile.x; i32[base + 1] = tile.y; i32[base + 2] = tile.z;
    words[base + 3] = t * nodesPerTile;
    const n = tileCells + 1;
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      floats[nodeBase + (t * nodesPerTile + (z * n + y) * n + x) * 4] = tile.phi(x, y, z);
    }
  });
  return { words, status: new Uint32Array([0, nodeCount, tileCount, words[12]]), tileCells, pitch: floats[4] };
}

function lattice(pitch, tile, tileCells, local) {
  return f32(pitch * f32(tile * tileCells + local));
}

function intersect(packed, ray, extra = {}) {
  return intersectSparseLiquidRay(packed.words, { status: packed.status, tMin: 0, tMax: 10, ...ray, ...extra });
}

function close(actual, expected, eps = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} vs ${expected}`);
}

test('empty version3 publication proves a miss over the ray interval', () => {
  const packed = pack({ tiles: [] });
  const hit = intersect(packed, { origin: [-1, 0, 0], direction: [1, 0, 0] });
  assert.equal(hit.valid, true);
  assert.equal(hit.exhausted, false);
  assert.equal(hit.hit, false);
  assert.equal(hit.t, -1);
});

test('failed status and invalid rays/headers are rejected before traversal', () => {
  const packed = pack({ tiles: [{ x: 0, y: 0, z: 0, phi: () => 1 }] });
  const failed = new Uint32Array(packed.status); failed[0] = 1;
  assert.throws(() => intersectSparseLiquidRay(packed.words, {
    status: failed, origin: [-1, 0, 0], direction: [1, 0, 0],
  }), /failed/);
  const incomplete = new Uint32Array(packed.status); incomplete[1] = packed.status[1] - 1;
  assert.throws(() => intersectSparseLiquidRay(packed.words, {
    status: incomplete, origin: [-1, 0, 0], direction: [1, 0, 0],
  }), /incomplete/);
  assert.throws(() => intersect(packed, { origin: [-1, 0], direction: [1, 0, 0] }), /ray/);
  assert.throws(() => intersect(packed, { origin: [-1, 0, 0], direction: [0, 0, 0] }), /ray/);
  assert.throws(() => intersect(packed, { origin: [-1, 0, 0], direction: [1, 0, 0], tMax: -1 }), /ray/);
  const header = packed.words.slice(); header[0] = 2;
  assert.throws(() => intersectSparseLiquidRay(header, {
    status: packed.status, origin: [-1, 0, 0], direction: [1, 0, 0],
  }), /header/);
});

test('analytic planar field: entry, exit, parallel miss, slanted hit, clipped miss', () => {
  const packed = pack({
    tiles: [{ x: 0, y: 0, z: 0, phi: (x) => lattice(1, 0, 2, x) - 0.5 }],
  });
  const planeX = 0.5;
  const entering = intersect(packed, { origin: [-1, 0.25, 0.25], direction: [2, 0, 0] });
  const expectedT = (planeX - (-1)) / 2;
  assert.equal(entering.hit, true);
  close(entering.t, expectedT);
  close(entering.position[0], planeX);
  close(entering.normal[0], -1);
  assert.ok(Math.hypot(entering.normal[1], entering.normal[2]) < 1e-12);
  assert.equal(entering.entering, true);

  const exiting = intersect(packed, { origin: [1.2, 0.25, 0.25], direction: [-1, 0, 0] });
  close(exiting.t, 1.2 - planeX);
  close(exiting.position[0], planeX);
  assert.equal(exiting.entering, false);

  const parallel = intersect(packed, { origin: [-1, 3, 0], direction: [0, 1, 0] });
  assert.equal(parallel.hit, false);
  assert.equal(parallel.valid, true);

  const slanted = intersect(packed, { origin: [-0.5, -0.5, 0.25], direction: [1, 1, 0] });
  close(slanted.t, 1);
  close(slanted.position[0], planeX);
  close(slanted.position[1], 0.5);

  const clipped = intersect(packed, { origin: [-1, 0.25, 0.25], direction: [1, 0, 0], tMax: 1.2 });
  assert.equal(clipped.hit, false);
  assert.equal(clipped.valid, true);
});

test('start inside reports the nearest exit rather than a miss', () => {
  const packed = pack({
    tiles: [{ x: 0, y: 0, z: 0, phi: (x) => 1 - lattice(1, 0, 2, x) }],
  });
  const planeX = 1;
  const hit = intersect(packed, { origin: [0.25, 0.5, 0.5], direction: [1, 0, 0] });
  assert.equal(hit.hit, true);
  close(hit.t, planeX - 0.25);
  close(hit.position[0], planeX);
  assert.equal(hit.entering, false);
});

test('separated tiles miss the unoccupied gap and hit each occupied brick independently', () => {
  const packed = pack({
    tiles: [
      { x: 0, y: 0, z: 0, phi: (x) => lattice(1, 0, 2, x) - 0.5 },
      { x: 2, y: 0, z: 0, phi: (x) => lattice(1, 2, 2, x) - 4.5 },
    ],
  });
  const first = intersect(packed, { origin: [-1, 0.25, 0.25], direction: [1, 0, 0] });
  close(first.t, 1.5);
  const gap = intersect(packed, { origin: [2.5, 0.25, 0.25], direction: [1, 0, 0], tMax: 1.4 });
  assert.equal(gap.hit, false);
  assert.equal(gap.valid, true);
  const second = intersect(packed, { origin: [3.5, 0.25, 0.25], direction: [1, 0, 0] });
  close(second.t, 1);
  close(second.position[0], 4.5);
});

test('shared-node seam matches the unique-face plane and does not invent a second root', () => {
  const packed = pack({
    tiles: [
      { x: 0, y: 0, z: 0, phi: (x) => lattice(1, 0, 2, x) - 2 },
      { x: 1, y: 0, z: 0, phi: (x) => lattice(1, 1, 2, x) - 2 },
    ],
  });
  const hit = intersect(packed, { origin: [0.25, 0.25, 0.25], direction: [1, 0, 0] });
  close(hit.t, 1.75);
  close(hit.position[0], 2);
  const alongSeam = intersect(packed, { origin: [2, -1, 0.25], direction: [0, 1, 0] });
  close(alongSeam.t, 1);
  close(alongSeam.position[0], 2);
  close(alongSeam.position[1], 0);
});

test('non-dyadic pitch uses exact GPU f32 lattice positions, not origin-plus-offset', () => {
  const pitch = f32(0.1), tileCells = 2, tile = 4095;
  const x0 = lattice(pitch, tile, tileCells, 0);
  const x1 = lattice(pitch, tile, tileCells, 1);
  const wrong1 = f32(x0 + f32(pitch * 1));
  assert.notEqual(x1, wrong1);
  const packed = pack({
    pitch, tileCells,
    tiles: [{ x: tile, y: 0, z: 0, phi: (x) => (x === 0 ? 1 : -1) }],
  });
  const planeX = x0 + 0.5 * (x1 - x0);
  const origin = [x0 - 1, 0.01, 0.01];
  const hit = intersect(packed, { origin, direction: [1, 0, 0] });
  assert.equal(hit.hit, true);
  close(hit.t, planeX - origin[0], 1e-9);
  close(hit.position[0], planeX, 1e-9);
  const wrongT = (x0 + 0.5 * (wrong1 - x0)) - origin[0];
  assert.ok(Math.abs(hit.t - wrongT) > 1e-12);
});

test('cubic product field returns the nearest of three independent analytic roots', () => {
  const pitch = 0.5, tileCells = 2;
  const packed = pack({
    pitch, tileCells,
    tiles: [{
      x: 0, y: 0, z: 0,
      phi: (x, y, z) => (lattice(pitch, 0, tileCells, x) - 0.25)
        * (lattice(pitch, 0, tileCells, y) - 0.5)
        * (lattice(pitch, 0, tileCells, z) - 0.75),
    }],
  });
  const origin = [0, 0, 0], direction = [1, 1, 1];
  const roots = [0.25, 0.5, 0.75];
  const first = intersect(packed, { origin, direction });
  close(first.t, roots[0]);
  const second = intersect(packed, { origin, direction, tMin: 0.3 });
  close(second.t, roots[1]);
  const third = intersect(packed, { origin, direction, tMin: 0.6 });
  close(third.t, roots[2]);
});

test('derivative-critical tangency is a hit; a lifted pair proves a miss', () => {
  const packed = pack({
    tiles: [{
      x: 0, y: 0, z: 0,
      phi: (x, y, z) => {
        const X = lattice(1, 0, 2, x), Y = lattice(1, 0, 2, y), Z = lattice(1, 0, 2, z);
        return (X - 0.5) * (Y - 0.5) + (Z - 0.5);
      },
    }],
  });
  const tangent = intersect(packed, { origin: [0, 0, 0.5], direction: [1, 1, 0] });
  assert.equal(tangent.hit, true);
  close(tangent.t, 0.5, 1e-9);
  close(tangent.position[0], 0.5, 1e-9);
  close(tangent.position[1], 0.5, 1e-9);
  close(tangent.normal[2], -1, 1e-6);

  const lifted = pack({
    tiles: [{
      x: 0, y: 0, z: 0,
      phi: (x, y, z) => {
        const X = lattice(1, 0, 2, x), Y = lattice(1, 0, 2, y), Z = lattice(1, 0, 2, z);
        return (X - 0.5) * (Y - 0.5) + (Z - 0.5) + 1e-5;
      },
    }],
  });
  const missHit = intersect(lifted, { origin: [0, 0, 0.5], direction: [1, 1, 0] });
  assert.equal(missHit.hit, false);
  assert.equal(missHit.valid, true);
  assert.equal(missHit.exhausted, false);
});

test('bounded work exhaustion does not claim a miss or an unproved hit', () => {
  const packed = pack({
    tiles: [
      { x: 0, y: 0, z: 0, phi: (x) => lattice(1, 0, 2, x) - 0.5 },
      { x: 1, y: 0, z: 0, phi: (x) => lattice(1, 1, 2, x) - 0.5 },
    ],
  });
  const hit = intersect(packed, { origin: [-1, 0.25, 0.25], direction: [1, 0, 0] }, { maxEvaluations: 1 });
  assert.equal(hit.valid, false);
  assert.equal(hit.exhausted, true);
  assert.equal(hit.hit, false);
  assert.equal(hit.t, -1);
});

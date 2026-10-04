import test from 'node:test';
import assert from 'node:assert/strict';
import { encloseLiquidVisibleVolume, encloseDirectedLiquidVolumeCells } from '../engine/water/surface-volume.mjs';
import { encloseSparseLiquidVisibleVolume } from '../engine/water/sparse-surface-volume.mjs';

const f32 = Math.fround;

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
  words[11] = referenceCapacity ?? 2**Math.ceil(Math.log2(Math.max(1,tileCount)));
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

function enclose(packed, options) {
  return encloseSparseLiquidVisibleVolume(packed.words, { status: packed.status, ...options });
}

test('dyadic plane volume across adjoining tiles matches the unique-cell analytic cut', () => {
  const pitch = 1, tileCells = 2, iso = .25;
  const packed = pack({
    pitch, tileCells,
    tiles: [
      { x: 0, y: 0, z: 0, phi: (x) => x === 0 ? 0 : 1 },
      { x: 1, y: 0, z: 0, phi: () => 1 },
    ],
  });
  const r = enclose(packed, { isoLevel: iso, absoluteToleranceM3: 1e-9 });
  assert.equal(r.converged, true);
  assert.ok(r.lowerVolumeM3 <= 15 && r.upperVolumeM3 >= 15);
  assert.ok(r.uncertaintyM3 <= 1e-9);
  assert.equal(r.nodeCount, 2 * 27);
});

test('trilinear product occupancy uses the complete unique-cell brick domain', () => {
  const iso = .125, expected = 1 - iso * (1 - Math.log(iso) + Math.log(iso) ** 2 / 2);
  const packed = pack({
    pitch: .5,
    tiles: [{ x: 0, y: 0, z: 0, phi: (x, y, z) => x*y*z/8 }],
  });
  const r = enclose(packed, { isoLevel: iso, absoluteToleranceM3: .01 });
  assert.equal(r.converged, true);
  assert.ok(r.lowerVolumeM3 <= expected && r.upperVolumeM3 >= expected);
  const dense = new Float32Array(32 + 8 * 4);
  dense.set([1, 1, 2, 2, 2, iso]); dense.set([0, 0, 0], 8); dense.set([1, 1, 1], 12);
  dense[32 + 7 * 4] = 1;
  const d = encloseLiquidVisibleVolume(dense, { absoluteToleranceM3: .01 });
  assert.ok(r.lowerVolumeM3 <= d.upperVolumeM3 && r.upperVolumeM3 >= d.lowerVolumeM3);
});

test('shared faces duplicate nodes but each brick owns only local cells 0..tileCells-1', () => {
  const packed = pack({
    tiles: [
      { x: 0, y: 0, z: 0, phi: () => 1 },
      { x: 1, y: 0, z: 0, phi: () => 1 },
    ],
  });
  const r = enclose(packed, { isoLevel: 0 });
  assert.equal(r.converged, true);
  assert.ok(r.lowerVolumeM3 <= 16 && r.upperVolumeM3 >= 16);
  assert.ok(r.uncertaintyM3 <= 128 * Number.EPSILON * 16);
});

test('non-dyadic pitch uses exact global f32(pitch*index), not dense origin reconstruction', () => {
  const pitch = f32(.1), tileCells = 2, tile = 4095;
  const i0 = tile * tileCells, exact0 = f32(pitch * i0), exact1 = f32(pitch * (i0 + 1));
  const wrong1 = f32(exact0 + f32(pitch * 1));
  assert.notEqual(exact1, wrong1);
  const packed = pack({
    pitch, tileCells,
    tiles: [{ x: tile, y: 0, z: 0, phi: x => 1-x }],
  });
  const r = enclose(packed, { isoLevel: 0 });
  const dx = exact1 - exact0, dy = f32(pitch * tileCells), dz = dy;
  const volume = dx * dy * dz;
  assert.ok(r.lowerVolumeM3 <= volume && r.upperVolumeM3 >= volume);
  const wrongDx = wrong1 - exact0;
  assert.notEqual(wrongDx * dy * dz, volume);
});

test('joint floor clip excludes the negative y half across adjoining vertical tiles', () => {
  const packed = pack({
    tiles: [
      { x: 0, y: -1, z: 0, phi: () => 1 },
      { x: 0, y: 0, z: 0, phi: () => 1 },
    ],
  });
  const r = enclose(packed, { isoLevel: 0, clipPlanes: [[0, 1, 0, 0]], absoluteToleranceM3: 1e-8 });
  assert.ok(r.lowerVolumeM3 <= 8 && r.upperVolumeM3 >= 8);
  assert.ok(r.uncertaintyM3 < 1e-8);
  assert.equal(r.clipPlaneCount, 1);
});

test('sticky failed status, invalid header/tile, length and nonzero tail are rejected', () => {
  const packed = pack({
    nodeCapacity: 55,
    tiles: [
      { x: 0, y: 0, z: 0, phi: () => 1 },
      { x: 1, y: 0, z: 0, phi: () => 1 },
    ],
  });
  const failed = new Uint32Array(packed.status); failed[0] = 1;
  assert.throws(() => encloseSparseLiquidVisibleVolume(packed.words, { status: failed }), /failed/);
  const incomplete = new Uint32Array(packed.status); incomplete[1] = packed.status[1] - 1;
  assert.throws(() => encloseSparseLiquidVisibleVolume(packed.words, { status: incomplete }), /incomplete/);
  const header = packed.words.slice(); header[0] = 2;
  assert.throws(() => encloseSparseLiquidVisibleVolume(header, { status: packed.status }), /header/);
  const unordered = packed.words.slice();
  const a = unordered.slice(32, 36), b = unordered.slice(36, 40);
  unordered.set(b, 32); unordered.set(a, 36);
  unordered[35] = 0; unordered[39] = 27;
  assert.throws(() => encloseSparseLiquidVisibleVolume(unordered, { status: packed.status }), /tile/);
  const offset = packed.words.slice(); offset[35] = 1;
  assert.throws(() => encloseSparseLiquidVisibleVolume(offset, { status: packed.status }), /tile/);
  const short = packed.words.slice(0, packed.words.length - 1);
  assert.throws(() => encloseSparseLiquidVisibleVolume(short, { status: packed.status }), /length/);
  const tail = packed.words.slice();
  tail[32 + 2 * 4 + 54 * 4] = 1;
  assert.throws(() => encloseSparseLiquidVisibleVolume(tail, { status: packed.status }), /tail/);
});

test('global work exhaustion leaves unresolved bounds instead of summing per-tile estimates', () => {
  const packed = pack({
    tiles: [
      { x: 0, y: 0, z: 0, phi: (x, y, z) => (x + y + z === 3 ? 1 : 0) },
      { x: 2, y: 0, z: 0, phi: (x, y, z) => (x + y + z === 3 ? 1 : 0) },
    ],
  });
  const r = enclose(packed, { isoLevel: .125, absoluteToleranceM3: 1e-15, maxRefinements: 1 });
  assert.equal(r.converged, false);
  assert.equal(r.limitedReason, 'refinements');
  assert.ok(r.uncertaintyM3 > 1e-15);
  assert.ok(r.refinements <= 1);
});

const corners=(lo,hi)=>Array.from({length:8},(_,i)=>lo.map((v,k)=>(i&(1<<k))?hi[k]:v));
test('explicit cells reject malformed geometry, scalar records and producer budgets',()=>{
  const lo=[0,0,0],hi=[1,1,1],values=Array(8).fill(1),points=corners(lo,hi);
  const run=(v=values,c=points,l=lo,h=hi)=>encloseDirectedLiquidVolumeCells(add=>{
    add(v,c,l,h);
  },{iso:0,nodeCount:8});
  for(const v of [[1],Array(8).fill(Infinity),Array(8).fill(NaN),Array(8).fill(.1)])assert.throws(()=>run(v),/canonical/);
  assert.throws(()=>run(values,points,[1,0,0],hi),/canonical/);
  assert.throws(()=>run(values,Array.from({length:8},()=>[0,0,0])),/corners/);
  assert.throws(()=>run(values,points,lo,[Infinity,1,1]),/canonical/);
  assert.throws(()=>encloseDirectedLiquidVolumeCells(add=>{add(values,points,lo,hi);},
    {iso:0,nodeCount:0}),/capacity/);
  assert.throws(()=>encloseDirectedLiquidVolumeCells(()=>1,{iso:0,nodeCount:0}),/synchronously/);
});

test('producer scratch mutation cannot alter queued refinement or retained material bounds',()=>{
  const values=Array.from({length:8},(_,i)=>(i&1)-.5),lo=[0,0,0],hi=[1,1,1];
  const result=encloseDirectedLiquidVolumeCells(add=>{
    add(values,corners(lo,hi),lo,hi);
    values.fill(1);lo.fill(-1);hi.fill(2);
  },{iso:0,nodeCount:8,absoluteToleranceM3:1e-9});
  assert.equal(result.converged,true);
  assert.ok(result.lowerVolumeM3<=.5&&result.upperVolumeM3>=.5);
});

test('sparse overlap disagreement rejects faces, edges and corners without counting them twice',()=>{
  for(const xyz of [[1,0,0],[1,1,0],[1,1,1]]){
    const p=pack({tiles:[{x:0,y:0,z:0,phi:()=>1},{x:xyz[0],y:xyz[1],z:xyz[2],phi:()=>2}]});
    assert.throws(()=>enclose(p),/shared node mismatch/);
  }
});

test('sparse decoder enforces geometric metric and local lattice limits',()=>{
  const p=pack({tiles:[{x:0,y:0,z:0,phi:()=>1}]});
  for(const [index,value] of [[4,2**-127],[5,2],[8,1]]){
    const words=p.words.slice();new Float32Array(words.buffer)[index]=value;
    assert.throws(()=>encloseSparseLiquidVisibleVolume(words,{status:p.status}),/header/);
  }
  const beyond=pack({tiles:[{x:2048,y:0,z:0,phi:()=>1}]});
  assert.throws(()=>enclose(beyond),/tile/);
  const collapsed=pack({pitch:Math.fround(.00001336),tileCells:4,
    tiles:[{x:4194304,y:0,z:0,phi:()=>1}]});
  assert.throws(()=>enclose(collapsed),/tile/);
});

test('sparse visit counters must describe complete whole-tile work',()=>{
  const empty=pack({expectedVisited:1});
  assert.throws(()=>enclose(empty),/visit counters/);
  for(const expectedVisited of [0,1,54]){
    const p=pack({expectedVisited,tiles:[{x:0,y:0,z:0,phi:()=>1}]});
    assert.throws(()=>enclose(p),/visit counters/);
  }
});

test('sparse scalar, curved glass and floor clipping enclose their joint analytic volume',()=>{
  const glass={innerRadius:.5,outerRadius:.75,height:1,bottomThickness:.25,
    worldToVessel:[1,0,0,0,0,1,0,0,0,0,1,0]};
  const p=pack({pitch:.5,tiles:[{x:0,y:0,z:0,phi:(_,y)=>y/2-.25}]});
  const expected=.5-Math.PI/4*(.75**2-.5**2)*.5;
  const result=enclose(p,{glass,clipPlanes:[[0,1,0,-.5]],absoluteToleranceM3:.005});
  assert.equal(result.converged,true);
  assert.equal(result.glassExcluded,true);
  assert.ok(result.lowerVolumeM3<=expected&&result.upperVolumeM3>=expected);
});

test('explicit cell bounds are snapshotted before material-aware refinement',()=>{
  const glass={innerRadius:.5,outerRadius:.75,height:1,bottomThickness:.25,
    worldToVessel:[1,0,0,0,0,1,0,0,0,0,1,0]};
  const run=mutate=>{
    const values=Array(8).fill(1),lo=[0,0,0],hi=[1,1,1];
    return encloseDirectedLiquidVolumeCells(add=>{
      add(values,corners(lo,hi),lo,hi);
      if(mutate){values.fill(-1);lo.fill(-1);hi.fill(2);}
    },{iso:0,nodeCount:8,glass,absoluteToleranceM3:.01});
  };
  assert.deepEqual(run(true),run(false));
});

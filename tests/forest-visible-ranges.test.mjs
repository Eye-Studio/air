import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOREST_VISIBLE_RANGES_POLICY,
  buildForestVisibleHierarchy,
  buildForestVisibleUnits,
  createForestVisibilityScratch,
  forestFullIndexRange,
  forestTreeConservativeBounds,
  forestVisibleRangesCover,
  measureForestIndexBounds,
  selectForestVisibleRanges,
  selectForestVisibleRangesHierarchical,
} from '../engine/render/forest-visible-ranges.mjs';
import { createRigidProPass } from '../rhi/rigid-pro-pass.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function lookAtVp(eye, target = [0, 0.5, 0], aspect = 1, fovY = Math.PI / 3, near = 0.1, far = 200) {
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(...f) || 1;
  f[0] /= fl; f[1] /= fl; f[2] /= fl;
  const up = [0, 1, 0];
  const r = [
    f[1] * up[2] - f[2] * up[1],
    f[2] * up[0] - f[0] * up[2],
    f[0] * up[1] - f[1] * up[0],
  ];
  const rl = Math.hypot(...r) || 1;
  r[0] /= rl; r[1] /= rl; r[2] /= rl;
  const u = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  const view = new Float32Array([
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]),
    -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
    f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2],
    1,
  ]);
  const t = Math.tan(fovY * 0.5);
  const proj = new Float32Array([
    1 / (aspect * t), 0, 0, 0,
    0, 1 / t, 0, 0,
    0, 0, far / (near - far), -1,
    0, 0, (far * near) / (near - far), 0,
  ]);
  const out = new Float32Array(16);
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + row] * view[col * 4 + k];
    out[col * 4 + row] = s;
  }
  return out;
}

/** Dense synthetic grid with authored AABBs (not a second mesh proxy). */
function denseGridUnits(nx = 24, nz = 24, spacing = 2) {
  const positions = [];
  const indices = [];
  const trees = [];
  let vert = 0;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const east = (ix - (nx - 1) / 2) * spacing;
      const north = (iz - (nz - 1) / 2) * spacing;
      const z = -north;
      const base = vert;
      positions.push(east - 0.2, 0, z, east + 0.2, 0, z, east, 1.2, z);
      indices.push(base, base + 1, base + 2);
      trees.push({
        id: trees.length, east, north, height: 1.2, radius: 0.25, groundHeight: 0,
        indexStart: trees.length * 3, indexCount: 3,
      });
      vert += 3;
    }
  }
  return buildForestVisibleUnits({
    mesh: { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
    trees,
    boundsMode: 'authored',
  });
}

function toyForest() {
  // Three disjoint trees along +Z in clip-friendly local space, then grass.
  const positions = new Float32Array([
    // tree0 near origin
    -0.2, 0, 0.4, 0.2, 0, 0.4, 0, 1, 0.4,
    // tree1 mid
    -0.2, 0, 0.6, 0.2, 0, 0.6, 0, 1, 0.6,
    // tree2 far (will be culled for a tight near frustum)
    5, 0, 0.5, 5.2, 0, 0.5, 5.1, 1, 0.5,
    // grass
    -1, 0, 0.3, 1, 0, 0.3, 0, 0.1, 0.35,
  ]);
  const indices = new Uint32Array([
    0, 1, 2,
    3, 4, 5,
    6, 7, 8,
    9, 10, 11,
  ]);
  const trees = [
    { id: 0, east: 0, north: -0.4, height: 1, radius: 0.2, groundHeight: 0, indexStart: 0, indexCount: 3 },
    { id: 1, east: 0, north: -0.6, height: 1, radius: 0.2, groundHeight: 0, indexStart: 3, indexCount: 3 },
    { id: 2, east: 5.1, north: -0.5, height: 1, radius: 0.2, groundHeight: 0, indexStart: 6, indexCount: 3 },
  ];
  const grassRange = { start: 9, count: 3 };
  return { mesh: { positions, indices }, trees, grassRange };
}

function triangleHasVertexInsideFrustum(mesh, firstIndex, indexCount, viewProjection, model) {
  const planesFor = (p) => {
    const world = [0, 0, 0, 0], clip = [0, 0, 0, 0];
    const v = [...p, 1];
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++)
      world[row] += model[col * 4 + row] * v[col];
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++)
      clip[row] += viewProjection[col * 4 + row] * world[col];
    return [
      clip[3] + clip[0], clip[3] - clip[0],
      clip[3] + clip[1], clip[3] - clip[1],
      clip[2], clip[3] - clip[2],
    ];
  };
  for (let i = firstIndex; i < firstIndex + indexCount; i += 3) {
    for (let k = 0; k < 3; k++) {
      const idx = mesh.indices[i + k] * 3;
      const p = [mesh.positions[idx], mesh.positions[idx + 1], mesh.positions[idx + 2]];
      const planes = planesFor(p);
      if (planes.every(d => d >= -1e-5)) return true;
    }
  }
  return false;
}

function covered(ranges, firstIndex, indexCount) {
  return ranges.some(r => r.firstIndex <= firstIndex && r.firstIndex + r.indexCount >= firstIndex + indexCount);
}

test('authored bounds match measured vertices; conservative pad is a proof outer bound', () => {
  const { mesh, trees } = toyForest();
  const authored = measureForestIndexBounds(mesh, trees[0].indexStart, trees[0].indexCount);
  assert.deepEqual(authored.min, [-0.2, 0, 0.4].map(Math.fround));
  assert.deepEqual(authored.max, [0.2, 1, 0.4].map(Math.fround));
  const cons = forestTreeConservativeBounds(trees[0]);
  assert.ok(cons.min[0] <= authored.min[0] && cons.max[0] >= authored.max[0]);
  assert.ok(cons.min[1] <= authored.min[1] && cons.max[1] >= authored.max[1]);
  assert.ok(cons.min[2] <= authored.min[2] && cons.max[2] >= authored.max[2]);
});

test('units pack source order, cover every tree+grass index once, and freeze bounds', () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  assert.equal(units.length, 4);
  assert.equal(units.reduce((n, u) => n + u.indexCount, 0), forest.mesh.indices.length);
  assert.deepEqual(units.map(u => [u.firstIndex, u.indexCount]), [[0, 3], [3, 3], [6, 3], [9, 3]]);
  assert.ok(Object.isFrozen(units) && Object.isFrozen(units[0].bounds.min));
  const pinned = units[0].bounds.min[0];
  forest.mesh.positions[0] = 99;
  assert.equal(units[0].bounds.min[0], pinned);
  const full = forestFullIndexRange(units);
  assert.deepEqual(full, { firstIndex: 0, indexCount: 12 });
});

test('frustum selection retains every unit with a vertex inside and packs contiguous survivors', () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  const vp = identity(), model = identity();
  const selected = selectForestVisibleRanges(units, vp, model);
  // tree0+tree1+grass visible and contiguous → one packed range; tree2 culled
  assert.equal(selected.fallback, false);
  assert.deepEqual(selected.ranges, [{ firstIndex: 0, indexCount: 6 }, { firstIndex: 9, indexCount: 3 }]);
  for (const unit of units) {
    const vertexHit = triangleHasVertexInsideFrustum(forest.mesh, unit.firstIndex, unit.indexCount, vp, model);
    if (vertexHit) assert.ok(covered(selected.ranges, unit.firstIndex, unit.indexCount), `dropped ${unit.id}`);
  }
  // Far tree culled
  assert.equal(covered(selected.ranges, 6, 3), false);
});

test('selection is view-history independent and never reorders source depth ties', () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  const a = selectForestVisibleRanges(units, identity(), identity());
  const b = selectForestVisibleRanges(units, identity(), identity());
  assert.deepEqual(a.ranges, b.ranges);
  const starts = a.ranges.map(r => r.firstIndex);
  assert.deepEqual(starts, [...starts].sort((x, y) => x - y));
});

test('explicit range-count overflow falls back to one span without dropping visibles', () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  // Force many islands: maxRanges=1 with non-contiguous survivors → fallback span
  const selected = selectForestVisibleRanges(units, identity(), identity(), { maxRanges: 1 });
  assert.equal(selected.fallback, true);
  assert.equal(selected.ranges.length, 1);
  assert.deepEqual(selected.ranges[0], { firstIndex: 0, indexCount: 12 });
  assert.ok(selected.packedRangeCount > 1);
  assert.equal(FOREST_VISIBLE_RANGES_POLICY.maxRanges, 256);
});

test('malformed units, matrices and budgets reject closed', () => {
  const forest = toyForest();
  assert.throws(() => buildForestVisibleUnits({ ...forest, trees: [] }));
  assert.throws(() => buildForestVisibleUnits({
    ...forest,
    trees: [{ ...forest.trees[0], indexStart: 1 }],
  }));
  const units = buildForestVisibleUnits(forest);
  assert.throws(() => selectForestVisibleRanges(units, identity(), identity(), { maxRanges: 0 }));
  assert.throws(() => selectForestVisibleRanges(units, Array(16).fill(0), identity()));
  assert.throws(() => buildForestVisibleHierarchy(units, { maxLeafUnits: 0 }));
});

test('hierarchy bakes over authored unit AABBs once and matches flat oracle selection', () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  const hierarchy = buildForestVisibleHierarchy(units, { maxLeafUnits: 2 });
  assert.ok(hierarchy.nodeCount >= 1);
  assert.equal(hierarchy.unitCount, units.length);
  assert.ok(Number.isFinite(hierarchy.bake.bakeMs));
  assert.ok(hierarchy.bake.nodeCount === hierarchy.nodeCount);
  const scratch = createForestVisibilityScratch(hierarchy);
  const poses = [
    identity(),
    lookAtVp([0, 1, -1], [0, 0.5, 0.5]),
    lookAtVp([8, 2, 0], [5, 0.5, 0.5]),
    lookAtVp([0, 20, 0], [0, 0, 0]),
  ];
  for (const vp of poses) {
    const flat = selectForestVisibleRanges(units, vp, identity());
    const hier = selectForestVisibleRangesHierarchical(hierarchy, vp, identity(), { scratch });
    assert.deepEqual(hier.ranges, flat.ranges);
    assert.equal(hier.selectedUnitCount, flat.selectedUnitCount);
    assert.equal(hier.fallback, flat.fallback);
    assert.ok(forestVisibleRangesCover(flat, hier));
    assert.equal(hier.hierarchyStats.mode, 'hierarchy');
    const starts = hier.ranges.map(r => r.firstIndex);
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  }
});

test('hierarchy overflow fallback preserves ascending cover of flat visibles', () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  const hierarchy = buildForestVisibleHierarchy(units, { maxLeafUnits: 1 });
  const flat = selectForestVisibleRanges(units, identity(), identity(), { maxRanges: 1 });
  const hier = selectForestVisibleRangesHierarchical(hierarchy, identity(), identity(), { maxRanges: 1 });
  assert.equal(flat.fallback, true);
  assert.equal(hier.fallback, true);
  assert.ok(forestVisibleRangesCover(flat, hier));
  assert.deepEqual(hier.ranges, flat.ranges);
});

test('dense-grid hierarchy equals flat across varied cameras and records node work', () => {
  const units = denseGridUnits(16, 16, 3);
  assert.equal(units.length, 256);
  const hierarchy = buildForestVisibleHierarchy(units, { maxLeafUnits: 4 });
  assert.ok(hierarchy.leafCount > 1);
  assert.ok(hierarchy.nodeCount <= FOREST_VISIBLE_RANGES_POLICY.hierarchyMaxNodes);
  const scratch = createForestVisibilityScratch(hierarchy);
  const cameras = [
    [0, 2, 0],
    [40, 8, -40],
    [-30, 12, 20],
    [0, 40, 0],
    [5, 1.5, 5],
  ];
  for (const eye of cameras) {
    const vp = lookAtVp(eye, [0, 0.5, 0]);
    const flat = selectForestVisibleRanges(units, vp, identity());
    const hier = selectForestVisibleRangesHierarchical(hierarchy, vp, identity(), { scratch });
    assert.deepEqual(
      { ranges: hier.ranges, selectedUnitCount: hier.selectedUnitCount, fallback: hier.fallback },
      { ranges: flat.ranges, selectedUnitCount: flat.selectedUnitCount, fallback: flat.fallback },
    );
    assert.ok(hier.hierarchyStats.visitedNodes <= hierarchy.nodeCount);
    assert.ok(hier.hierarchyStats.testedUnits <= units.length);
  }
});

async function rigidFixture() {
  const events = [];
  const device = {
    limits: { maxBufferSize: 1e6 },
    createBindGroupLayout: d => ({ d }), createPipelineLayout: d => ({ d }),
    createShaderModule: d => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async d => ({ d }),
    createBuffer: () => { events.push(['buffer']); return { destroy() {} }; },
    createBindGroup: d => { events.push(['group']); return { d }; },
    queue: { writeBuffer() { events.push(['write']); } },
  };
  const encoder = {
    beginRenderPass(d) {
      events.push(['pass', d]);
      return {
        setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {},
        setVertexBuffer() {}, setIndexBuffer() {},
        drawIndexed(...args) { events.push(['draw', ...args]); },
        end() { events.push(['end']); },
      };
    },
  };
  const owner = await createRigidProPass(device, { maxDraws: 1 });
  const mesh = owner.upload({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2],
  }, {}, {});
  events.length = 0;
  const input = {
    frame: new Float32Array(104),
    viewport: { x: 0, y: 0, width: 8, height: 6 },
    colorView: {}, hitView: {}, materialView: {}, sceneHitView: {}, depthView: {},
  };
  return { owner, encoder, mesh, input, events };
}

test('rigid Pro legacy default unchanged: omitted ranges emit one full drawIndexed', async () => {
  const f = await rigidFixture();
  try {
    f.owner.beginFrame();
    f.owner.encode(f.encoder, f.mesh, f.input);
    assert.deepEqual(f.events.filter(e => e[0] === 'draw'), [['draw', 12]]);
    assert.equal(f.events.filter(e => e[0] === 'pass').length, 1);
  } finally { f.owner.dispose(); }
});

test('drawRanges share one pass/upload slot; indexRanges alias matches parent ABI', async () => {
  const f = await rigidFixture();
  try {
    f.owner.beginFrame();
    const ranges = [{ firstIndex: 0, indexCount: 3 }, { firstIndex: 6, indexCount: 6 }];
    f.owner.encode(f.encoder, f.mesh, { ...f.input, drawRanges: ranges });
    assert.deepEqual(f.events.filter(e => e[0] === 'draw'), [
      ['draw', 3, 1, 0, 0, 0],
      ['draw', 6, 1, 6, 0, 0],
    ]);
    for (const name of ['buffer', 'write', 'group', 'pass', 'end'])
      assert.equal(f.events.filter(e => e[0] === name).length, 1);
    assert.throws(() => f.owner.encode(f.encoder, f.mesh, f.input), /budget/);
  } finally { f.owner.dispose(); }

  const g = await rigidFixture();
  try {
    g.owner.beginFrame();
    g.owner.encode(g.encoder, g.mesh, {
      ...g.input,
      indexRanges: [{ firstIndex: 3, indexCount: 3 }],
    });
    assert.deepEqual(g.events.filter(e => e[0] === 'draw'), [['draw', 3, 1, 3, 0, 0]]);
  } finally { g.owner.dispose(); }
});

test('empty drawRanges consume no slot; malformed ranges reject before GPU side effects', async () => {
  const f = await rigidFixture();
  try {
    f.owner.encode(null, f.mesh, { drawRanges: [] });
    assert.deepEqual(f.events, []);
    f.owner.beginFrame();
    f.owner.encode(f.encoder, f.mesh, f.input);
    const before = f.events.length;
    f.owner.encode(null, f.mesh, { drawRanges: [] });
    assert.equal(f.events.length, before);
  } finally { f.owner.dispose(); }

  const bad = [
    [{ firstIndex: 0, indexCount: 0 }],
    [{ firstIndex: 1, indexCount: 3 }],
    [{ firstIndex: 0, indexCount: 6 }, { firstIndex: 3, indexCount: 3 }],
  ];
  for (const drawRanges of bad) {
    const h = await rigidFixture();
    try {
      h.owner.beginFrame();
      assert.throws(() => h.owner.encode(h.encoder, h.mesh, { ...h.input, drawRanges }), /index ranges/);
      assert.deepEqual(h.events, []);
    } finally { h.owner.dispose(); }
  }
});

test('hierarchy empty selection yields empty drawRanges that skip encode; overflow uses fallback span', async () => {
  const forest = toyForest();
  const units = buildForestVisibleUnits(forest);
  const hierarchy = buildForestVisibleHierarchy(units, { maxLeafUnits: 1 });
  const farVp = lookAtVp([0, 1, -80], [0, 0.5, -90]);
  const empty = selectForestVisibleRangesHierarchical(hierarchy, farVp, identity());
  assert.equal(empty.selectedUnitCount, 0);
  assert.deepEqual(empty.ranges, []);

  const f = await rigidFixture();
  try {
    f.owner.beginFrame();
    f.owner.encode(f.encoder, f.mesh, { ...f.input, drawRanges: empty.ranges });
    assert.deepEqual(f.events, []);
  } finally { f.owner.dispose(); }

  const overflow = selectForestVisibleRangesHierarchical(hierarchy, identity(), identity(), { maxRanges: 1 });
  assert.equal(overflow.fallback, true);
  assert.equal(overflow.ranges.length, 1);
  const g = await rigidFixture();
  try {
    g.owner.beginFrame();
    g.owner.encode(g.encoder, g.mesh, { ...g.input, drawRanges: overflow.ranges });
    assert.deepEqual(g.events.filter(e => e[0] === 'draw'), [
      ['draw', overflow.ranges[0].indexCount, 1, overflow.ranges[0].firstIndex, 0, 0],
    ]);
    assert.equal(g.events.filter(e => e[0] === 'pass').length, 1);
  } finally { g.owner.dispose(); }
});

test('host color encode packet receives drawRanges when present; omitted stays full draw', async () => {
  const source = await import('node:fs').then(fs =>
    fs.readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8'));
  const start = source.indexOf('      drawRigidSurfaces(draws,viewport,view){');
  const end = source.indexOf('      drawRocketPlume(', start);
  const events = [];
  const matrix = new Float32Array(104);
  const ranges = [{ firstIndex: 0, indexCount: 3 }, { firstIndex: 6, indexCount: 6 }];
  const draws = [
    { mesh: { id: 'ground' }, frame: matrix },
    { mesh: { id: 'forest' }, frame: matrix, drawRanges: ranges },
  ];
  const frame = { fov: 60, proCharacterOutput: { viewSlot: 1 }, enableForestGrass: false };
  const targets = {
    state: { fxColorView: {}, gbufHit0View: {}, gbufHit2View: {}, characterDepthView: {} },
    copyMetricDepthForCharacter() { return {}; },
  };
  const env = {
    frame, targets, encoder: {}, grassCover: null, grassContext: null, grassPass: null,
    window: {},
    ensureForestSunMap() {},
    sunReceiver: () => null,
    rigidPass: {
      encode(_encoder, mesh, packet) {
        events.push({
          mesh: mesh.id,
          hasRanges: packet.drawRanges !== undefined,
          drawRanges: packet.drawRanges,
          clearDepth: packet.clearDepth,
        });
      },
    },
  };
  const api = new Function(...Object.keys(env), 'return {' + source.slice(start, end) + '};')(...Object.values(env));
  api.drawRigidSurfaces(draws, { x: 0, y: 0, width: 8, height: 8 }, {});
  assert.deepEqual(events, [
    { mesh: 'ground', hasRanges: false, drawRanges: undefined, clearDepth: true },
    { mesh: 'forest', hasRanges: true, drawRanges: ranges, clearDepth: false },
  ]);
  assert.equal(frame.rigidComposed, true);

  events.length = 0;
  api.drawRigidSurfaces([{ mesh: { id: 'only' }, frame: matrix }], { x: 0, y: 0, width: 8, height: 8 }, {});
  assert.deepEqual(events, [
    { mesh: 'only', hasRanges: false, drawRanges: undefined, clearDepth: true },
  ]);
});

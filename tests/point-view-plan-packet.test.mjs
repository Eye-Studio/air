import test from 'node:test';
import assert from 'node:assert/strict';
import { packPointViewPlanPacket, POINT_VIEW_PLAN_PACKET_MAGIC,
  POINT_VIEW_PLAN_PACKET_HEADER_BYTES, POINT_VIEW_PLAN_PACKET_CELL_BYTES } from '../engine/terrain/point-view-plan-packet.mjs';
import { planPointViewQualification } from '../engine/terrain/point-view-qualification.mjs';

function leaf(x0, y0, x1, y1, valid = true) {
  const directionBounds = [[-.2, .3], [-1, -.9], [0, .1]];
  return { rectangle: { x0, y0, x1, y1 }, directionBounds,
    result: valid ? { status: 'continuous-ray-bundle-candidate', directionBounds: structuredClone(directionBounds),
      sourceHeight: [-123.4, 567.8], tRange: [0, 1000.1] } : { status: 'fallback' } };
}
const plan = (width = 7, height = 5, maxDepth = 2) => ({ maxDepth, totalPixels: width * height,
  coveragePhases: [0, 2, 4], leaves: [leaf(0, 0, width, height)] });
const read = packet => new DataView(packet.data.buffer, packet.data.byteOffset, packet.data.byteLength);
function spans(low, high, depth) {
  if (!depth) return [[low, high]];
  const mid = Math.floor((low + high) / 2);
  return [...spans(low, mid, depth - 1), ...spans(mid, high, depth - 1)];
}
// CPU mirror of the bounded WGSL traversal, checked against pixel ownership.
function cellIndex(pixel, extent, grid) {
  let low = 0, high = extent, index = 0;
  for (let level = 0; level < 4 && (1 << level) < grid; level++) {
    const mid = Math.floor((low + high) / 2), right = pixel >= mid;
    index = index * 2 + Number(right);
    if (right) low = mid; else high = mid;
  }
  return index;
}
function cameraUniforms(width, height) {
  const u = Array(124).fill(0);
  u[0] = width; u[1] = height; u[7] = 60;
  u[74] = -1; u[76] = 1; u[81] = 1;
  return u;
}

test('independent LE ABI, row-major replication, padding and owned bytes', () => {
  const input = plan(), packet = packPointViewPlanPacket(input), view = read(packet);
  assert.deepEqual([POINT_VIEW_PLAN_PACKET_MAGIC, POINT_VIEW_PLAN_PACKET_HEADER_BYTES, POINT_VIEW_PLAN_PACKET_CELL_BYTES], [0x50565731, 32, 48]);
  assert.deepEqual([packet.gridSize, packet.width, packet.height, packet.data.byteLength], [4, 7, 5, 800]);
  assert.deepEqual(Array.from(packet.data.slice(0, 4)), [0x31, 0x57, 0x56, 0x50]);
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => view.getUint32(i * 4, true)), [0x50565731, 4, 7, 5, 21, 0, 0, 0]);
  for (let i = 0; i < 16; i++) {
    const offset = 32 + i * 48;
    assert.equal(view.getFloat32(offset + 32, true), 1);
    assert.equal(view.getFloat32(offset + 40, true), 0);
    assert.equal(view.getFloat32(offset + 44, true), 0);
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(view.getFloat32(offset + axis * 4, true) <= input.leaves[0].directionBounds[axis][0]);
      assert.ok(view.getFloat32(offset + 16 + axis * 4, true) >= input.leaves[0].directionBounds[axis][1]);
    }
    assert.ok(view.getFloat32(offset + 12, true) <= -123.4);
    assert.ok(view.getFloat32(offset + 28, true) >= 567.8);
    assert.ok(view.getFloat32(offset + 36, true) >= 1000.1);
  }
  const snapshot = packet.data.slice();
  input.leaves[0].directionBounds[0][0] = -2;
  input.leaves[0].result.sourceHeight.fill(999);
  input.coveragePhases.fill(1); input.leaves.length = 0;
  assert.deepEqual(packet.data, snapshot);
  const another = packPointViewPlanPacket(plan());
  packet.data.fill(0); assert.deepEqual(another.data, snapshot);
});

test('odd mixed coarse/fine partition and fallback cells', () => {
  const input = plan();
  input.leaves = [leaf(0, 0, 3, 5), leaf(3, 0, 7, 2, false),
    leaf(3, 2, 5, 5), leaf(5, 2, 7, 5, false)];
  const packet = packPointViewPlanPacket(input), view = read(packet);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const valid = x < 2 || (y >= 2 && x === 2), offset = 32 + (y * 4 + x) * 48;
    assert.equal(view.getFloat32(offset + 32, true), Number(valid));
    if (!valid) assert.ok(packet.data.slice(offset, offset + 48).every(v => v === 0));
  }
});

test('tiny targets retain empty zero cells even at maximum grid size', () => {
  for (const [width, height] of [[1, 1], [2, 3], [3, 1]]) {
    const packet = packPointViewPlanPacket(plan(width, height, 4)), view = read(packet);
    const xs = spans(0, width, 4), ys = spans(0, height, 4);
    assert.equal(packet.data.byteLength, 12320);
    let count = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const nonempty = xs[x][0] !== xs[x][1] && ys[y][0] !== ys[y][1];
      const offset = 32 + (y * 16 + x) * 48;
      assert.equal(view.getFloat32(offset + 32, true), Number(nonempty));
      if (nonempty) count++;
      else assert.ok(packet.data.slice(offset, offset + 48).every(v => v === 0));
    }
    assert.equal(count, width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = 32 + (cellIndex(y, height, 16) * 16 + cellIndex(x, width, 16)) * 48;
      assert.equal(view.getFloat32(offset + 32, true), 1);
    }
  }
});

test('rounding uses adjacent f32 only when needed, including negatives and subnormals', () => {
  const input = plan(1, 1, 0), item = input.leaves[0];
  item.directionBounds = [[-1 - 2 ** -25, -1 + 2 ** -26], [-1e-50, 1e-50], [.5, 1]];
  item.result.directionBounds = structuredClone(item.directionBounds);
  item.result.sourceHeight = [-1000 - 2 ** -16, -100 + 2 ** -20];
  item.result.tRange = [0, 1 + 2 ** -25];
  const view = read(packPointViewPlanPacket(input));
  assert.equal(view.getFloat32(32, true), -1 - 2 ** -23);
  assert.equal(view.getFloat32(48, true), -1 + 2 ** -24);
  assert.equal(view.getFloat32(36, true), -(2 ** -149));
  assert.equal(view.getFloat32(52, true), 2 ** -149);
  assert.equal(view.getFloat32(40, true), .5);
  assert.equal(view.getFloat32(56, true), 1);
  assert.equal(view.getFloat32(44, true), -1000 - 2 ** -14);
  assert.equal(view.getFloat32(60, true), -100 + 2 ** -17);
  assert.equal(view.getFloat32(68, true), 1 + 2 ** -23);
});

test('rejects malformed bounds, statuses, rectangles, phases, overlap and gaps', () => {
  const mutations = [
    p => { p.maxDepth = 5; }, p => { p.maxDepth = -1; }, p => { p.maxDepth = 1.5; },
    p => { p.coveragePhases = []; }, p => { p.coveragePhases = [0, 0]; },
    p => { p.coveragePhases = [5]; }, p => { p.coveragePhases = [1.5]; },
    p => { p.leaves = []; }, p => { p.leaves.push(structuredClone(p.leaves[0])); },
    p => { p.leaves[0].rectangle.x0 = 1; }, p => { p.leaves[0].rectangle.x0 = .5; },
    p => { p.leaves[0].rectangle.x0 = -1; }, p => { p.leaves[0].rectangle.x1 = 0; },
    p => { p.leaves[0].rectangle.x1 = 32769; }, p => { p.totalPixels++; },
    p => { p.width = 8; }, p => { p.leaves[0].result.status = 'candidate'; },
    p => { p.leaves[0].result.sourceHeight = [-12001, 0]; },
    p => { p.leaves[0].result.sourceHeight = [0, 10001]; },
    p => { p.leaves[0].result.sourceHeight = [1, 0]; },
    p => { p.leaves[0].result.sourceHeight = [NaN, 0]; },
    p => { p.leaves[0].result.directionBounds[0][0] = -.1; },
    p => { p.leaves[0].directionBounds[0] = [-3, 0]; },
    p => { p.leaves[0].directionBounds[0] = [0, Infinity]; },
    p => { p.leaves[0].directionBounds[0] = [1, -1]; },
    p => { p.leaves[0].directionBounds = new Array(3); },
    p => { p.leaves[0].result.directionBounds = new Array(3); },
    p => { p.leaves[0].result.sourceHeight = new Array(2); },
    ...[[1, 10], [0, 0], [0, 50001], [0, Infinity]].map(range => p => { p.leaves[0].result.tRange = range; }),
    p => { p.leaves = [leaf(0, 0, 3, 5), leaf(5, 0, 7, 5)]; },
    p => { p.leaves = [leaf(0, 0, 5, 5), leaf(3, 0, 7, 5)]; },
    p => { p.leaves[0].rectangle.x0 = 2; },
  ];
  for (const [i, mutate] of mutations.entries()) {
    const input = plan(); mutate(input);
    assert.throws(() => packPointViewPlanPacket(input), undefined, `mutation ${i}`);
  }
  for (const invalid of [null, {}, { maxDepth: 1000000 }]) assert.throws(() => packPointViewPlanPacket(invalid));
});

test('largest legal dimensions and phases stay within fixed byte budget', () => {
  const input = plan(32768, 32768, 4); input.coveragePhases = [4, 3, 2, 1, 0];
  const packet = packPointViewPlanPacket(input);
  assert.equal(packet.data.byteLength, 32 + 256 * 48);
  assert.ok(packet.data.byteLength <= 16384);
  assert.equal(read(packet).getUint32(16, true), 31);
});

test('accepts a real planner output without requiring new plan properties', () => {
  const uniforms = Array(124).fill(0);
  uniforms[0] = 7; uniforms[1] = 5; uniforms[7] = 60;
  uniforms[74] = -1; uniforms[76] = 1; uniforms[81] = 1;
  const input = planPointViewQualification({ inspect: () => ({ status: 'fallback' }) }, uniforms,
    { maxDepth: 2, maxLeaves: 16 });
  const packet = packPointViewPlanPacket(input);
  assert.deepEqual([packet.width, packet.height], [7, 5]);
  assert.ok(packet.data.slice(32).every(v => v === 0));
});

test('11x11 fully split fallback planner repro packs without unaligned rectangles', () => {
  const input = planPointViewQualification({ inspect: () => ({ status: 'fallback' }) }, cameraUniforms(11, 11),
    { maxDepth: 3, maxLeaves: 64 });
  assert.equal(input.leaves.length, 64);
  const packet = packPointViewPlanPacket(input);
  assert.ok(packet.data.slice(32).every(v => v === 0));
});

test('seeded uneven planner leaves agree with recursive pixel lookup at every depth', () => {
  let seed = 0x414952;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  let mixed = 0;
  for (let trial = 0; trial < 80; trial++) {
    const width = 1 + random() % 47, height = 1 + random() % 43, maxDepth = trial % 5;
    let visits = 0;
    const owner = { inspect({ directionBounds }) {
      visits++;
      return visits === 1 || random() % 3 === 0 || directionBounds.some(([lo, hi]) => lo < -2 || hi > 2) ? { status: 'fallback' }
        : { status: 'continuous-ray-bundle-candidate', directionBounds,
          sourceHeight: [-visits, visits], tRange: [0, 1000 + visits] };
    } };
    const input = planPointViewQualification(owner, cameraUniforms(width, height), { maxDepth, maxLeaves: 256 });
    if (new Set(input.leaves.map(l => l.depth)).size > 1) mixed++;
    const packet = packPointViewPlanPacket(input), view = read(packet), grid = packet.gridSize;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const leaf = input.leaves.find(({ rectangle: r }) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
      assert.ok(leaf);
      const offset = 32 + (cellIndex(y, height, grid) * grid + cellIndex(x, width, grid)) * 48;
      const valid = leaf.result.status === 'continuous-ray-bundle-candidate';
      assert.equal(view.getFloat32(offset + 32, true), Number(valid));
      if (valid) assert.equal(view.getFloat32(offset + 36, true), leaf.result.tRange[1]);
    }
  }
  assert.ok(mixed > 0);
});

test('actual 788x559 source fixture still packs with bounded recursive shader lookup', async () => {
  const { buildPointSeedWriterFixture } = await import('../tools/point-seed-writer-fixture.mjs');
  const built = await buildPointSeedWriterFixture();
  assert.deepEqual([built.fixture.width, built.fixture.height], [788, 559]);
  assert.ok(built.bytes.plan.byteLength >= 80 && built.bytes.plan.byteLength <= 16384);
  assert.match(built.fixture.code, /level<4u/);
  assert.match(built.fixture.code, /let midpoint=\(lower\+upper\)\/2u/);
  assert.match(built.fixture.code, /let right=pixel>=midpoint/);
  assert.doesNotMatch(built.fixture.code, /\(\(pixel\+vec2u\(1u\)\)\*grid/);
});

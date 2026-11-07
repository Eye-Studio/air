import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { planDofReactiveView, DOF_REACTIVE_MAX_RADIUS } from '../engine/render/dof-reactive-plan.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-reactive.js', import.meta.url), 'utf8'), context);
const ray = context.window.EngineShaderChunks.webgpuRay;
const seed = ray.createRayDofReactiveSeedWGSL();
const horizontal = ray.createRayDofReactiveDilateWGSL('horizontal');
const vertical = ray.createRayDofReactiveDilateWGSL('vertical');

// Independent literal reduction overlap oracle: carry every contributing full-
// resolution pixel, rather than using the production stride/span bound.
function supports(full) {
  const base = Math.ceil(full / 2);
  let cells = Array.from({ length: base }, (_, i) => new Set([2 * i, Math.min(full - 1, 2 * i + 1)]));
  const levels = [cells];
  for (let l = 1; l < 6 && cells.length > 1; l++) {
    const n = cells.length, d = Math.max(1, Math.floor(n / 2));
    const next = Array.from({ length: d }, (_, j) => {
      const result = new Set();
      for (let i = 0; i < n; i++) if (Math.min((j + 1) * n, (i + 1) * d) > Math.max(j * n, i * d))
        for (const source of cells[i]) result.add(source);
      return result;
    });
    levels.push(next); cells = next;
  }
  return levels;
}
function verifySupport(full, radius) {
  const base = Math.ceil(full / 2);
  for (const cells of supports(full)) for (let p = 0; p < full; p++) {
    const t = (p + .5) * cells.length / (2 * base) - .5;
    for (const j of [Math.floor(t), Math.floor(t) + 1]) {
      const cell = cells[Math.max(0, Math.min(cells.length - 1, j))];
      for (const source of cell) assert.ok(Math.abs(source - p) <= radius,
        `W=${full} p=${p} source=${source} radius=${radius}`);
    }
  }
}

test('plan packs exact local-eye ABI, RGBA8 byte budget, mips and dispatches', () => {
  const rect = [129, 0, 129, 81], plan = planDofReactiveView({ inputRect: rect });
  assert.equal(plan.frameBytes.byteLength, 32); assert.equal(plan.uniformBytes, 32);
  assert.equal(plan.textureBytes, 129 * 81 * 12);
  assert.deepEqual(plan.size, [129, 81]);
  assert.deepEqual([...new Uint32Array(plan.frameBytes.buffer)], [...rect, ...plan.radii, 0, 0]);
  assert.deepEqual(plan.mipSizes, [[65, 41], [32, 20], [16, 10], [8, 5], [4, 2], [2, 1]]);
  assert.deepEqual(plan.workgroups, { reactiveSeed: [17, 11], reactiveHorizontal: [2, 81], reactiveVertical: [129, 1] });
  rect.fill(0); assert.deepEqual(plan.size, [129, 81]);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.radii) && Object.isFrozen(plan.workgroups));
  assert.ok(plan.mipSizes.every(Object.isFrozen));
  const other = planDofReactiveView({ inputRect: [129, 0, 129, 81] });
  plan.frameBytes.fill(0); assert.equal(new Uint32Array(other.frameBytes.buffer)[0], 129);
});

test('odd recursive mip footprints are covered, including the ratio-only counterexample', () => {
  for (let w = 1; w <= 97; w++) {
    const plan = planDofReactiveView({ inputRect: [0, 0, w, 1] });
    verifySupport(w, plan.radii[0]); assert.equal(plan.radii[1], 0);
  }
  for (const w of [125, 129, 255, 509, 1021, 2045]) {
    const p = planDofReactiveView({ inputRect: [0, 0, w, 1] }); verifySupport(w, p.radii[0]);
  }
  const odd = planDofReactiveView({ inputRect: [0, 0, 2045, 81] });
  assert.ok(odd.radii[0] >= 156 + 4); assert.ok(odd.radii[0] > 103);
  // Cartesian products inherit both independent axis bounds (bilinear/trilinear).
  for (const [w, h] of [[3, 5], [17, 9], [63, 31]]) {
    const p = planDofReactiveView({ inputRect: [0, 0, w, h] });
    verifySupport(w, p.radii[0]); verifySupport(h, p.radii[1]);
  }
});

test('planner validates dense bounded rectangles and keeps large views within tile capacity', () => {
  for (const inputRect of [undefined, [], Array(4), [0, 0, 0, 1], [-1, 0, 1, 1],
    [0, 0, 1.5, 1], [0, 0, 65536, 1], [1, 0, 65535, 1], [0, 0, NaN, 1]])
    assert.throws(() => planDofReactiveView({ inputRect }), RangeError);
  for (const w of [193, 383, 1023, 2047, 4095, 16383, 65535]) {
    const p = planDofReactiveView({ inputRect: [0, 0, w, 1] });
    assert.ok(p.radii[0] <= DOF_REACTIVE_MAX_RADIUS && p.radii[0] <= w - 1);
  }
  assert.equal(128 + 2 * DOF_REACTIVE_MAX_RADIUS <= 1024, true);
});

test('seed uses source offset, actual motion lanes, provenance bits and nonfinite rejection', () => {
  assert.match(seed, /let p = frame.inputRect.xy \+ gid.xy/);
  assert.match(seed, /textureLoad\(motionIn, vec2i\(p\), 0\)\.zw/);
  assert.match(seed, /bitcast<u32>\(flags\).*0x7f800000u/);
  assert.match(seed, /bitcast<vec2u>\(motion\).*0x7f800000u/);
  const expression = /reactive = (\(u32\(flags \+ 0\.01\)[^;]+);/.exec(seed)[1].replace(/\b(\d+)u\b/g, '$1');
  const evaluate = new Function('flags', 'motion', 'u32', 'dot', `return ${expression};`);
  const predicate = (flags, motion) => !Number.isFinite(flags) || flags < 0 || flags > 65504 ||
    motion.some(v => !Number.isFinite(v)) || evaluate(flags, motion, Math.trunc, (a, b) => a[0] * b[0] + a[1] * b[1]);
  for (const flags of [2, 18, 64, 80]) assert.equal(predicate(flags, [0, 0]), true);
  for (const flags of [0, 16, 48]) assert.equal(predicate(flags, [0, 0]), false);
  assert.equal(predicate(0, [.006, .008]), false); assert.equal(predicate(0, [.008, .008]), true);
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(predicate(0, [value, 0]), true); assert.equal(predicate(value, [0, 0]), true);
  }
  for (const source of [seed, horizontal, vertical]) {
    assert.match(source, /texture_storage_2d<rgba8unorm, write>/);
    assert.doesNotMatch(source, /texture_storage_2d<r8unorm|sampler|traceScene/);
  }
});

test('shared-tile dilation has one unconditional barrier before lane returns and safe indices', () => {
  for (const [axis, source] of [['horizontal', horizontal], ['vertical', vertical]]) {
    assert.match(source, /array<u32, 1024>/); assert.match(source, /@workgroup_size\(128, 1, 1\)/);
    assert.equal((source.match(/workgroupBarrier\(\)/g) || []).length, 1);
    assert.ok(source.indexOf('workgroupBarrier()') < source.indexOf('return;'));
    assert.match(source, /index = index \+ 128u/); assert.match(source, /reactiveTile\[lane \+ i\]/);
    assert.ok(source.includes(`frame.params.${axis === 'horizontal' ? 'x' : 'y'}`));
    for (const radius of [0, 1, 36, 160, DOF_REACTIVE_MAX_RADIUS]) for (const width of [1, 3, 127, 128, 129]) {
      const input = Array.from({ length: width }, (_, i) => i === Math.floor(width / 2) ? 1 : 0);
      for (let group = 0; group < Math.ceil(width / 128); group++) {
        const tile = Array(1024).fill(undefined);
        for (let lane = 0; lane < 128; lane++) for (let i = lane; i < 128 + 2 * radius; i += 128)
          tile[i] = input[Math.max(0, Math.min(width - 1, group * 128 + i - radius))];
        for (let lane = 0; lane < 128 && group * 128 + lane < width; lane++) {
          const p = group * 128 + lane;
          const actual = tile.slice(lane, lane + 2 * radius + 1).some(v => v === 1);
          assert.equal(actual, input.some((v, i) => v && Math.abs(i - p) <= radius));
          assert.ok(tile.slice(lane, lane + 2 * radius + 1).every(v => v !== undefined));
        }
      }
    }
  }
  for (const axis of [undefined, 'x', 0, null, {}]) assert.throws(() => ray.createRayDofReactiveDilateWGSL(axis), /axis/);
});

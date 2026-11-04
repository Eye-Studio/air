import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSpecularStageProbePlan, decodeSpecularStageProbe } from '../rhi/specular-stage-probe.mjs';

function fixture() {
  return {
    frame: { viewOffsetX: 7, viewWidth: 5, viewHeight: 3, targetWidth: 12, targetHeight: 3 },
    transport: { plan: { tiles: [
      { x: 0, y: 0, width: 3, height: 3 },
      { x: 3, y: 0, width: 2, height: 3 },
    ], scratchBytes: 9 * 8 } },
    manifest: { recordStride: 8, stages: [{ id: 'prepare' }, { id: 'resolve' }] },
  };
}
const points = () => [{ x: 11, y: 2 }, { x: 7, y: 0 }, { x: 9, y: 2 }];

test('stereo framebuffer coordinates, partial edge stride and stable copy order', () => {
  const plan = buildSpecularStageProbePlan(fixture(), points());
  assert.deepEqual(plan, {
    schemaVersion: 1, kind: 'specular-stage-probe-plan', recordStride: 8,
    points: points(), stageIds: ['prepare', 'resolve'], totalBytes: 48,
    copies: [
      { tileIndex: 0, stageIndex: 0, pointIndex: 1, sourceOffset: 0, destinationOffset: 0, byteLength: 8 },
      { tileIndex: 0, stageIndex: 0, pointIndex: 2, sourceOffset: 64, destinationOffset: 8, byteLength: 8 },
      { tileIndex: 0, stageIndex: 1, pointIndex: 1, sourceOffset: 0, destinationOffset: 16, byteLength: 8 },
      { tileIndex: 0, stageIndex: 1, pointIndex: 2, sourceOffset: 64, destinationOffset: 24, byteLength: 8 },
      { tileIndex: 1, stageIndex: 0, pointIndex: 0, sourceOffset: 40, destinationOffset: 32, byteLength: 8 },
      { tileIndex: 1, stageIndex: 1, pointIndex: 0, sourceOffset: 40, destinationOffset: 40, byteLength: 8 },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
  assert.deepEqual(buildSpecularStageProbePlan(fixture(), points()), plan);
});

test('invalid points, coverage and complete scratch extent reject', () => {
  for (const invalid of [[], Array(17).fill({ x: 7, y: 0 }),
    [{ x: 7, y: 0 }, { x: 7, y: 0 }], [{ x: 7.5, y: 0 }],
    [{ x: 6, y: 0 }], [{ x: 12, y: 0 }], [{ x: 7, y: 3 }],
    [{ x: 7, y: -1 }], [{ x: NaN, y: 0 }], [{ x: 7, y: Infinity }]]) {
    assert.throws(() => buildSpecularStageProbePlan(fixture(), invalid));
  }
  for (const mutate of [
    c => c.transport.plan.tiles.pop(),
    c => c.transport.plan.tiles.push({ x: 0, y: 0, width: 5, height: 3 }),
    c => c.transport.plan.scratchBytes = 71,
    c => c.frame.targetWidth = 11,
    c => c.frame.targetHeight = 2,
  ]) {
    const c = fixture(); mutate(c);
    assert.throws(() => buildSpecularStageProbePlan(c, points()));
  }
});

test('whole view must fit target even when the selected point fits both', () => {
  const p = [{ x: 7, y: 0 }];
  assert.doesNotThrow(() => buildSpecularStageProbePlan(fixture(), p));
  for (const mutate of [c => c.frame.targetWidth = 11, c => c.frame.targetHeight = 2]) {
    const c = fixture(); mutate(c);
    assert.throws(() => buildSpecularStageProbePlan(c, p), /view outside target/);
  }
});

test('every tile must fit view including unselected tiles and exact edges remain valid', () => {
  const p = [{ x: 7, y: 0 }];
  assert.doesNotThrow(() => buildSpecularStageProbePlan(fixture(), p));
  for (const tile of [
    { x: 3, y: 0, width: 3, height: 3 },
    { x: 3, y: 0, width: 2, height: 4 },
    { x: 5, y: 0, width: 1, height: 1 },
    { x: 3, y: 3, width: 1, height: 1 },
  ]) {
    const c = fixture(); c.transport.plan.tiles[1] = tile;
    assert.throws(() => buildSpecularStageProbePlan(c, p), /tile outside view/);
  }
  const c = fixture(); c.transport.plan.tiles[0].width = 6;
  assert.throws(() => buildSpecularStageProbePlan(c, p), /tile outside view/);
});

test('malformed metadata, unsafe arithmetic and source overflow reject', () => {
  const mutations = [
    c => c.manifest.stages = [],
    c => c.manifest.stages = Array.from({ length: 17 }, (_, i) => ({ id: `${i}` })),
    c => c.manifest.stages[1].id = 'prepare',
    c => c.manifest.stages[0].id = '',
    c => c.manifest.stages[0].id = '   ',
    c => c.manifest.stages[0].id = 3,
    ...[0, -4, 6, 16388, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(value =>
      c => c.manifest.recordStride = value),
    c => c.frame.viewOffsetX = Number.MAX_SAFE_INTEGER,
    c => c.frame.viewWidth = 0,
    c => c.transport.plan.scratchBytes = Infinity,
    c => c.transport.plan.tiles = [],
    c => c.transport.plan.tiles[0].width = 0,
    c => c.transport.plan.tiles[0].x = Number.MAX_SAFE_INTEGER,
  ];
  for (const mutate of mutations) {
    const c = fixture(); mutate(c);
    assert.throws(() => buildSpecularStageProbePlan(c, points()), 'invalid capture');
  }
  assert.throws(() => buildSpecularStageProbePlan(null, points()));
  const c = fixture();
  c.frame = { viewOffsetX: 0, viewWidth: Number.MAX_SAFE_INTEGER, viewHeight: 3,
    targetWidth: Number.MAX_SAFE_INTEGER, targetHeight: 3 };
  c.transport.plan.tiles = [{ x: 0, y: 0, width: Number.MAX_SAFE_INTEGER, height: 3 }];
  c.transport.plan.scratchBytes = Number.MAX_SAFE_INTEGER;
  assert.throws(() => buildSpecularStageProbePlan(c, [{ x: 1, y: 2 }]), /product/);
  c.frame = { viewOffsetX: 0, viewWidth: 2 ** 52, viewHeight: 2,
    targetWidth: 2 ** 52, targetHeight: 2 };
  c.transport.plan.tiles = [{ x: 0, y: 0, width: Number.MAX_SAFE_INTEGER / 2 + 0.5, height: 2 }];
  c.transport.plan.scratchBytes = Number.MAX_SAFE_INTEGER;
  assert.throws(() => buildSpecularStageProbePlan(c, [{ x: 0, y: 1 }]), /product/);
});

test('1 MiB budget is inclusive and 16-point/16-stage limits are supported', () => {
  const c = fixture();
  c.frame = { viewOffsetX: 0, viewWidth: 16, viewHeight: 1, targetWidth: 16, targetHeight: 1 };
  c.transport.plan = { tiles: [{ x: 0, y: 0, width: 16, height: 1 }], scratchBytes: 16 * 16384 };
  c.manifest = { recordStride: 4096, stages: Array.from({ length: 16 }, (_, i) => ({ id: `s${i}` })) };
  const p = Array.from({ length: 16 }, (_, x) => ({ x, y: 0 }));
  assert.equal(buildSpecularStageProbePlan(c, p).totalBytes, 1024 * 1024);
  c.manifest.recordStride = 4100;
  assert.throws(() => buildSpecularStageProbePlan(c, p), /budget/);
  c.manifest.recordStride = 16384;
  assert.equal(buildSpecularStageProbePlan(c, [p[0]]).recordStride, 16384);
});

test('inputs and returned plan share no mutable data', () => {
  const c = fixture(), p = points();
  const before = structuredClone({ c, p });
  const plan = buildSpecularStageProbePlan(c, p);
  assert.deepEqual({ c, p }, before);
  c.manifest.stages[0].id = 'changed'; p[0].x = 999;
  assert.equal(plan.stageIds[0], 'prepare'); assert.equal(plan.points[0].x, 11);
  plan.points[1].x = 100; plan.stageIds[1] = 'other';
  assert.equal(p[1].x, 7); assert.equal(c.manifest.stages[1].id, 'resolve');
});

test('decoder reads LE words in copies order from a byte-offset view without aliasing', () => {
  const plan = buildSpecularStageProbePlan(fixture(), points());
  const storage = new Uint8Array(plan.totalBytes + 9).fill(0xa5);
  const bytes = storage.subarray(5, 5 + plan.totalBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < bytes.length / 4; i++) view.setUint32(i * 4, 0x12345678 + i, true);
  const before = Uint8Array.from(storage), planBefore = structuredClone(plan);
  const records = decodeSpecularStageProbe(plan, bytes);
  assert.deepEqual(records, plan.copies.map((copy, i) => ({
    pointIndex: copy.pointIndex, ...plan.points[copy.pointIndex], stageId: plan.stageIds[copy.stageIndex],
    stageIndex: copy.stageIndex, tileIndex: copy.tileIndex, words: [0x12345678 + i * 2, 0x12345679 + i * 2],
  })));
  assert.deepEqual(storage, before); assert.deepEqual(plan, planBefore);
  bytes.fill(0); assert.equal(records[0].words[0], 0x12345678);
  records[0].words[0] = 99; assert.equal(bytes[0], 0);
});

test('decoder rejects wrong extents/nonbytes and any wholly unwritten record', () => {
  const plan = buildSpecularStageProbePlan(fixture(), points());
  for (const bytes of [null, [], new ArrayBuffer(plan.totalBytes), new Uint32Array(plan.totalBytes / 4),
    new Uint8Array(plan.totalBytes - 1), new Uint8Array(plan.totalBytes + 1)]) {
    assert.throws(() => decodeSpecularStageProbe(plan, bytes));
  }
  const bytes = new Uint8Array(plan.totalBytes);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 0xdeadbeef, true);
  assert.doesNotThrow(() => decodeSpecularStageProbe(plan, bytes));
  view.setUint32(20, 0xdeadbeef, true);
  assert.throws(() => decodeSpecularStageProbe(plan, bytes), /sentinel/);
});

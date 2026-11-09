import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { planIndirectContinuation, packIndirectContinuationUniforms,
  withIndirectTileUniforms } from '../engine/render/indirect-continuation-plan.mjs';
import { buildIndirectSkyContinuation } from '../shaders/webgpu/indirect-sky-continuation.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

test('odd rectangles cover every pixel exactly once in view-local row-major order', () => {
  for (const [width, height, tileWidth, tileHeight] of
    [[131, 67, 64, 64], [17, 9, 7, 3], [1, 1, 64, 64], [65, 129, 64, 64]]) {
    const plan = planIndirectContinuation({ width, height, tileWidth, tileHeight });
    const coverage = new Uint8Array(width * height);
    let previous = -1;
    for (const [index, tile] of plan.tiles.entries()) {
      const [x, y] = tile.origin, [w, h] = tile.size;
      assert.ok(y * width + x > previous);
      previous = y * width + x;
      assert.equal(tile.offset, index * plan.uniformStride);
      assert.equal(tile.pixels, w * h);
      assert.equal(tile.lanes, 4 * w * h);
      assert.equal(tile.sunSlots, 48 * w * h);
      assert.equal(tile.hitSlots, 8 * w * h);
      assert.ok(w <= tileWidth && h <= tileHeight && x + w <= width && y + h <= height);
      for (let yy = y; yy < y + h; yy++) {
        for (let xx = x; xx < x + w; xx++) coverage[yy * width + xx]++;
      }
    }
    assert.ok(coverage.every(count => count === 1));
    assert.equal(plan.tileCount, plan.tiles.length);
  }
});

test('separate stereo views never add an eye offset to tile origins', () => {
  const left = planIndirectContinuation({ width: 65, height: 33 });
  const right = planIndirectContinuation({ width: 65, height: 33, uEye: 65 });
  assert.deepEqual(left, right);
  assert.deepEqual(right.tiles.map(tile => tile.origin), [[0, 0], [64, 0]]);
});

test('validates dimensions, tile area, alignment and caps before metadata allocation', () => {
  for (const name of ['width', 'height', 'tileWidth', 'tileHeight', 'maxTiles', 'maxBufferSize']) {
    for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '64', null]) {
      assert.throws(() => planIndirectContinuation({ width: 64, height: 64, [name]: value }), RangeError);
    }
  }
  for (const alignment of [0, 8, 17, 48, 65537, 131072, NaN]) {
    assert.throws(() => planIndirectContinuation({ width: 1, height: 1, alignment }), RangeError);
  }
  for (const alignment of [16, 32, 64, 256, 65536]) {
    const plan = planIndirectContinuation({ width: 1, height: 1, alignment });
    assert.equal(plan.uniformStride, Math.max(32, alignment));
    assert.equal(plan.uniformBytes, plan.uniformStride);
  }
  assert.throws(() => planIndirectContinuation({ width: 2 ** 24 + 1, height: 1 }), /width/);
  assert.throws(() => planIndirectContinuation({ width: 1, height: 2 ** 24 + 1 }), /height/);
  assert.throws(() => planIndirectContinuation({ width: 1, height: 1, tileWidth: 65 }), /area/);
  assert.throws(() => planIndirectContinuation({ width: 65, height: 1, maxTiles: 1 }), /maxTiles/);
  assert.throws(() => planIndirectContinuation({ width: 65, height: 1, maxBufferSize: 511 }), /uniformBytes/);
  assert.equal(planIndirectContinuation({ width: 65, height: 1, maxBufferSize: 512 }).uniformBytes, 512);
  assert.throws(() => planIndirectContinuation({ width: 2 ** 24, height: 2 ** 24 }), /maxTiles/);
  assert.throws(() => planIndirectContinuation({ width: 2 ** 24, height: 2 ** 24,
    tileWidth: 1, tileHeight: 1, maxTiles: Number.MAX_SAFE_INTEGER,
    maxBufferSize: Number.MAX_SAFE_INTEGER }), /uniformBytes/);
  assert.throws(() => planIndirectContinuation({ width: 65537, height: 1,
    tileWidth: 1, tileHeight: 1, alignment: 65536, maxTiles: 65537,
    maxBufferSize: Number.MAX_SAFE_INTEGER }), /offset range/);
  const limit = planIndirectContinuation({ width: 2 ** 24, height: 1, tileWidth: 4096, tileHeight: 1 });
  assert.equal(limit.tileCount, 4096);
  assert.equal(limit.tiles.at(-1).origin[0] + limit.tiles.at(-1).size[0], 2 ** 24);
});

test('plans and nested tiles are immutable', () => {
  const plan = planIndirectContinuation({ width: 65, height: 3 });
  for (const value of [plan, plan.tiles, ...plan.tiles,
    ...plan.tiles.flatMap(tile => [tile.origin, tile.size])]) assert.ok(Object.isFrozen(value));
  assert.throws(() => { plan.width = 1; }, TypeError);
  assert.throws(() => { plan.tiles[0].origin[0] = 2; }, TypeError);
  assert.throws(() => plan.tiles.push({}), TypeError);
});

test('packs exact little-endian tile/admission layouts, unique tags and zero padding', () => {
  const plan = planIndirectContinuation({ width: 65, height: 67 });
  const packed = packIndirectContinuationUniforms(plan, 0xfffffffc);
  const tags = new Set();
  assert.equal(new Set(Object.values(packed).map(bytes => bytes.buffer)).size, 4);
  for (const [role, bytes] of Object.entries(packed)) {
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.length, plan.uniformBytes);
    const view = new DataView(bytes.buffer);
    for (const [index, tile] of plan.tiles.entries()) {
      const tag = 0xfffffffc + index;
      const expected = role === 'tile' ? [...tile.origin, ...tile.size, tag, 0, 0, 0] :
        [tile.pixels * ({ viewAdmission: 4, sunAdmission: 48, hitAdmission: 8 })[role], tag, ...tile.size];
      assert.deepEqual(expected.map((_, word) => view.getUint32(tile.offset + word * 4, true)), expected);
      assert.ok(bytes.subarray(tile.offset + expected.length * 4, tile.offset + plan.uniformStride).every(v => v === 0));
      if (role === 'tile') tags.add(view.getUint32(tile.offset + 16, true));
    }
  }
  assert.equal(tags.size, plan.tileCount);
  const compact = planIndirectContinuation({ width: 1, height: 1, alignment: 16 });
  assert.equal(packIndirectContinuationUniforms(compact, 1).tile.length, 32);
});

test('rejects zero, fractional, nonfinite and wrapping tags before allocating planes', () => {
  const plan = planIndirectContinuation({ width: 65, height: 1 });
  for (const tag of [0, -1, 1.5, NaN, Infinity, 2 ** 32, 0xffffffff, '1', undefined]) {
    assert.throws(() => packIndirectContinuationUniforms(plan, tag), RangeError);
  }
  assert.throws(() => packIndirectContinuationUniforms({ ...plan }, 1), TypeError);
  assert.doesNotThrow(() => packIndirectContinuationUniforms(plan, 0xfffffffe));
});

test('actual ten-stage graph gets only used dynamic uniforms and binding-sorted resource roles', async () => {
  const h = await loadRayTransport('glass');
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), { window: h.window });
  const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
    primaryWater: false, cloudTransport: false, lineLighting: false, pruneStageFunctions: false });
  const graph = buildIndirectSkyContinuation({ canonical, selector: h.window.EngineWgslModuleSelector,
    bodyRadius: 6371000, sceneLayout: { entries: contracts.sceneLayout },
    indirectLayout: { entries: contracts.layouts.indirect }, fieldLayout: { entries: [
      { binding: 0, visibility: 4, texture: { sampleType: 'unfilterable-float' } },
      { binding: 1, visibility: 4, buffer: { type: 'uniform', minBindingSize: 80 } }] } });
  assert.equal(graph.stages.length, 10);
  for (const stage of graph.stages) {
    const before = structuredClone(stage);
    const adapted = withIndirectTileUniforms(stage);
    assert.deepEqual(stage, before);
    assert.equal(adapted.resources, stage.resources);
    assert.equal(adapted.code, stage.code);
    assert.notEqual(adapted.bindGroups, stage.bindGroups);
    for (const [groupIndex, group] of adapted.bindGroups.entries()) {
      const expected = [];
      for (const entry of [...group.entries].sort((a, b) => a.binding - b.binding)) {
        const selected = entry.buffer?.type === 'uniform' &&
          ((groupIndex === 2 && [4, 7, 8, 11].includes(entry.binding)) || (groupIndex === 3 && entry.binding === 3));
        assert.equal(entry.buffer?.hasDynamicOffset === true, selected, `${stage.id}/${groupIndex}/${entry.binding}`);
        if (selected) expected.push(stage.resources[`${groupIndex}:${entry.binding}`]);
      }
      assert.deepEqual(adapted.dynamicRoles[groupIndex], expected);
    }
    if (stage.id.endsWith('Root')) {
      assert.deepEqual(adapted.dynamicRoles[3], [stage.id.replace('Root', 'Admission')]);
    }
  }
  const resolve = withIndirectTileUniforms(graph.stages.find(stage => stage.id === 'resolve'));
  assert.deepEqual(resolve.dynamicRoles[2], ['viewAdmission', 'sunAdmission', 'tile']);
  const synthetic = { resources: { '2:8': 'tile', '2:4': 'viewAdmission' }, bindGroups:
    [{ entries: [] }, { entries: [] }, { entries: [
      { binding: 8, buffer: { type: 'uniform' } }, { binding: 4, buffer: { type: 'uniform' } }] }] };
  assert.deepEqual(withIndirectTileUniforms(synthetic).dynamicRoles[2], ['viewAdmission', 'tile']);
});

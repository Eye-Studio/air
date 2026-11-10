import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {directTransportCostLedger} from '../tools/direct-transport-cost-ledger.mjs';

const h = await loadRayTransport('direct');
const context = {window: {}};
vm.runInNewContext(readFileSync(new URL('../rhi/glass-transport-plan.js', import.meta.url), 'utf8'), context);
const planAPI = context.window.EngineGlassTransportPlan;
const params = {maxSpheres: 32, worldGeometry: true, orbitalGeometry: false,
  primaryWater: false, cloudTransport: false, globalRelief: true,
  lineLighting: true, proPrimarySkyMiss: true};
const canonical = h.manifest.buildDirectTransportWGSL(h.ray, params);
const composed = h.window.EngineDirectQueryComposer.composeClearDirectTransport(canonical);
const unlit = h.window.EngineDirectQueryComposer.composeClearDirectTransport(
  h.manifest.buildDirectTransportWGSL(h.ray, {...params, lineLighting: false}));

function input(graph = composed, overrides = {}) {
  const stageCatalog = graph.manifest.stageCatalog ?? h.manifest.DIRECT_TRANSPORT_STAGES;
  const executionStages = graph.manifest.executionStageIds
    ? h.window.EngineDirectShadowQueryBuilder.executionStages(graph) : stageCatalog;
  return {planAPI, stageCatalog, executionStages, sources: graph.files,
    viewWidth: 1280, viewHeight: 720, recordStride: graph.manifest.bytesPerPixel, ...overrides};
}

function verify(options) {
  const before = JSON.stringify({...options, planAPI: undefined});
  const ledger = directTransportCostLedger(options);
  const plan = planAPI.selectTilePlan(options);
  assert.equal(ledger.scratchBytes, plan.scratchBytes);
  assert.equal(ledger.parameterBytes, plan.parameterBytes);
  assert.equal(ledger.tileCount, plan.tiles.length);
  // Independent closed form: both supported tile edges are multiples of 8.
  const xy = Math.ceil(options.viewWidth / 8) * Math.ceil(options.viewHeight / 8);
  const depths = options.executionStages.map(stage => stage.workgroupsZ ?? 1);
  const depthSum = depths.reduce((a, b) => a + b, 0);
  const pixels = options.viewWidth * options.viewHeight;
  assert.equal(ledger.dispatchCount, plan.tiles.length * depths.length);
  assert.equal(ledger.workgroups, xy * depthSum);
  assert.equal(ledger.launchedInvocations, xy * 64 * depthSum);
  assert.equal(ledger.logicalInvocations, pixels * depthSum);
  assert.equal(ledger.edgeWasteInvocations, (xy * 64 - pixels) * depthSum);
  for (const row of ledger.byDepth) {
    const count = depths.filter(depth => depth === row.depth).length;
    assert.equal(row.executionsPerTile, count);
    assert.equal(row.dispatchCount, plan.tiles.length * count);
    assert.equal(row.workgroups, xy * row.depth * count);
    assert.equal(row.launchedInvocations, xy * row.depth * count * 64);
  }
  assert.equal(ledger.byDepth.reduce((n, row) => n + row.launchedInvocations, 0), ledger.launchedInvocations);
  assert.equal(ledger.wholeViewScratchBytes, pixels * options.recordStride);
  assert.equal(ledger.residentBytes, ledger.scratchBytes + ledger.parameterBytes);
  assert.equal(JSON.stringify({...options, planAPI: undefined}), before, 'inputs unchanged');
  return ledger;
}

test('actual canonical and clear composed catalogs differ from their execution schedules', () => {
  const base = verify(input(canonical));
  const candidate = verify(input());
  const noLines = verify(input(unlit));
  assert.equal(base.executionsPerTile, h.manifest.DIRECT_TRANSPORT_STAGES.length);
  assert.equal(candidate.catalogStageCount, 18);
  assert.equal(candidate.uniqueSourceCount, 13);
  assert.equal(candidate.executionsPerTile, 59);
  assert.equal(noLines.executionsPerTile, 19);
  assert.equal(candidate.recordStride, 464);
  assert.ok(candidate.stageTotals.some(row => row.occurrences > 1));
  assert.deepEqual(candidate.byDepth.map(row => row.depth), [1, 5, 10, 13]);
  assert.equal(candidate.scratchBytes, 128 * 128 * 464);
  const stringSchedule = input();
  stringSchedule.executionStages = composed.manifest.executionStageIds;
  assert.deepEqual(directTransportCostLedger(stringSchedule), candidate);
});

for (const [name, width, height, tile128, tile256] of [
  ['720p', 1280, 720, 60, 15],
  ['1080p', 1920, 1080, 135, 40],
  ['odd tails', 259, 263, 9, 4],
]) {
  test(`${name}: exact edge waste, dispatches and per-tile versus whole-view memory`, () => {
    for (const graph of [canonical, composed]) {
      const small = verify(input(graph, {viewWidth: width, viewHeight: height}));
      const large = verify(input(graph, {viewWidth: width, viewHeight: height, preferredTileEdge: 256}));
      assert.equal(small.tileCount, tile128);
      assert.equal(large.tileCount, tile256);
      assert.equal(small.launchedInvocations, large.launchedInvocations);
      assert.equal(small.tileWidth, 128);
      assert.equal(large.tileWidth, 256);
      assert.equal(large.parameterBytes, tile256 * 256);
      assert.equal(large.scratchBytes, Math.min(256, width) * Math.min(256, height) * graph.manifest.bytesPerPixel);
      assert.ok(large.scratchBytes < large.wholeViewScratchBytes);
      assert.equal(large.edgeWastePixels, name === 'odd tails' ? 1579 : 0);
    }
  });
}

test('odd side-by-side XR eyes account per view, not the whole target as scratch', () => {
  const left = verify(input(composed, {viewWidth: 1081, viewHeight: 1201,
    targetWidth: 2161, preferredTileEdge: 256}));
  const right = verify(input(composed, {viewWidth: 1080, viewHeight: 1201,
    viewOffsetX: 1081, targetWidth: 2161, preferredTileEdge: 256}));
  assert.equal(left.tileCount, 25);
  assert.equal(right.tileCount, 25);
  assert.equal(left.pixels + right.pixels, 2161 * 1201);
  assert.equal(left.wholeViewScratchBytes + right.wholeViewScratchBytes, left.wholeTargetScratchBytes);
  assert.equal(left.scratchBytes, right.scratchBytes);
  assert.equal(left.parameterBytes + right.parameterBytes, 50 * 256);
  assert.equal(left.edgeWastePixels, 1088 * 1208 - 1081 * 1201);
  assert.equal(right.edgeWastePixels, 1080 * 1208 - 1080 * 1201);
});

test('actual resource and dispatch limits produce 128 fallback or rejection', () => {
  for (const limits of [
    {maxStorageBufferBindingSize: 128 * 128 * 464},
    {maxBufferSize: 128 * 128 * 464},
    {maxComputeWorkgroupsPerDimension: 16},
  ]) {
    const ledger = verify(input(composed, {preferredTileEdge: 256, limits}));
    assert.equal(ledger.tileWidth, 128);
    assert.equal(ledger.tileCount, 60);
  }
  const tiny = verify(input(composed, {viewWidth: 17, viewHeight: 9,
    preferredTileEdge: 256, limits: {maxComputeWorkgroupsPerDimension: 13}}));
  assert.equal(tiny.tileCount, 1);
  assert.equal(tiny.scratchBytes, 17 * 9 * 464);
  assert.throws(() => directTransportCostLedger(input(composed, {
    limits: {maxStorageBufferBindingSize: 128 * 128 * 464 - 1}})), /limits/);
  assert.throws(() => directTransportCostLedger(input(composed, {
    limits: {maxComputeWorkgroupsPerDimension: 12}})), /workgroupsZ/);
});

test('finite bounded descriptors reject invalid depth, schedules, limits and arithmetic overflow', () => {
  for (const depth of [0, -1, 1.5, NaN, Infinity, '5', null, 65536, Number.MAX_SAFE_INTEGER]) {
    const options = input();
    options.stageCatalog = options.stageCatalog.map((stage, i) => i ? stage : {...stage, workgroupsZ: depth});
    assert.throws(() => directTransportCostLedger(options), /workgroupsZ/);
  }
  for (const patch of [
    {viewWidth: 0}, {viewHeight: NaN}, {viewWidth: Infinity}, {viewHeight: 1.5},
    {viewOffsetX: -1}, {targetWidth: 1279}, {recordStride: 17},
    {preferredTileEdge: 64}, {limits: {maxBufferSize: NaN}},
    {viewWidth: 0xffffffff, viewHeight: 0xffffffff},
    {viewWidth: 1_000_000, viewHeight: 1_000_000, recordStride: 1_000_000_000},
    {viewWidth: 1_000_000, viewHeight: 100_000},
    {executionStages: []}, {executionStages: Array(129).fill('directPrepare')},
    {executionStages: ['missing']}, {stageCatalog: []},
    {sources: {}}, {limits: null},
  ]) assert.throws(() => directTransportCostLedger(input(composed, patch)), undefined, JSON.stringify(patch));
  const duplicate = input();
  duplicate.stageCatalog = [...duplicate.stageCatalog, duplicate.stageCatalog[0]];
  assert.throws(() => directTransportCostLedger(duplicate), /Unique/);
  const wrongDepth = input();
  wrongDepth.executionStages = [{...wrongDepth.executionStages[0], workgroupsZ: 2}, ...wrongDepth.executionStages.slice(1)];
  assert.throws(() => directTransportCostLedger(wrongDepth), /depth/);
  const unused = input();
  unused.executionStages = unused.executionStages.filter(stage => stage.id !== 'directCompose');
  assert.throws(() => directTransportCostLedger(unused), /Unused/);
});

test('aggregate invocation overflow rejects even when tile planning remains small', () => {
  const stage = {id: 'bounded', workgroupsZ: 65536};
  assert.throws(() => directTransportCostLedger(input(composed, {
    viewWidth: 32768, viewHeight: 32768, recordStride: 16,
    limits: {maxComputeWorkgroupsPerDimension: 65536},
    stageCatalog: [stage], executionStages: Array(128).fill(stage), sources: undefined,
  })), /invocations|Invocations/);
});

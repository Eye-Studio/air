import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { preparePrimaryGlassDemand } from '../rhi/primary-glass-demand.mjs';

const { ray, manifest } = await loadRayTransport('glass');
const context = { window: {}, URLSearchParams, location: { search: '' }, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
vm.createContext(context);
for (const path of ['shaders/webgpu/wgsl-module-selector.js', 'rhi/glass-transport-plan.js', 'rhi/webgpu-glass-transport.js'])
  vm.runInContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), context);
const functionRange = context.window.EngineWgslModuleSelector.functionRange;
const source = ray.createRayProGBufferCommonWGSL(), compiled = [];
const runtime = await preparePrimaryGlassDemand({ device: {}, source, functionRange,
  pipelineCache: { async getCompute(_device, descriptor) { compiled.push(descriptor); return Object.freeze({ entry: descriptor.entryPoint }); } } });

test('actual demand preparation supplies immutable default banks with the canonical decoder', () => {
  assert.deepEqual(runtime.dispatchDepths, [1, 3, 12]); assert.ok(Object.isFrozen(runtime.dispatchDepths));
  assert.equal(compiled.length, 2);
  assert.equal(functionRange(compiled[0].code, 'unpackHitFlags').text, functionRange(source, 'unpackHitFlags').text);
  assert.match(compiled[1].code, /glassDemandDispatchDepths=array<u32,3>\(1u,3u,12u\)/);
});

function exercise(stages, stride, depths, expectAdmission) {
  const buffers = [], events = [], dispatches = [], tokenDepths = [];
  const device = { limits: {}, createBindGroup: descriptor => descriptor, createBuffer(descriptor) {
    const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
    const b = { destroys: 0, getMappedRange: () => data, unmap() {}, destroy() { this.destroys++; } };
    buffers.push(b); return b;
  } };
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({ device,
    layouts: { read: 'read', write: 'write' }, targetWidth: 257, targetHeight: 129,
    recordStride: stride, stages, label: 'glass', preferredTileEdge: 128 });
  let stage, group, dynamicOffset, plan, prepared = 0, finished = 0, open = false;
  const encoder = { beginComputePass() {
    assert.equal(open, false); open = true; events.push('begin');
    return { setPipeline(value) { stage = value; }, setBindGroup(index, value, offsets) {
      if (index === 2) { group = value.layout; dynamicOffset = offsets[0]; }
    }, dispatchWorkgroups(...size) { dispatches.push({ stage, group, dynamicOffset, size }); },
      dispatchWorkgroupsIndirect(_buffer, offset) { dispatches.push({ stage, group, dynamicOffset, offset }); },
      end() { open = false; events.push('end'); } };
  } };
  const pipelines = Object.fromEntries(stages.map(s => [s.id, s.id]));
  transport.encode(encoder, pipelines, 'borrowed scene', 'borrowed effects', 257, 129, 0, {
    indirectDepths: depths,
    prepareIndirect(selected) {
      assert.equal(events.length, 0); prepared++; plan = selected; events.push('prepare');
      return { dispatch(pass, tile, depth) {
        assert.ok(depths.includes(depth)); tokenDepths.push([tile, depth]);
        pass.dispatchWorkgroupsIndirect('borrowed indirect', depths.indexOf(depth) * plan.tiles.length * 12 + tile * 12);
      }, finish() { finished++; events.push('finish'); } };
    },
  });
  assert.equal(prepared, Number(expectAdmission)); assert.equal(finished, Number(expectAdmission));
  const expectedPlan = context.window.EngineGlassTransportPlan.createPlan({
    viewWidth: 257, viewHeight: 129, recordStride: stride, tileWidth: 128, tileHeight: 128 });
  assert.equal(expectedPlan.tiles.length, 6);
  const expected = Array.from(expectedPlan.tiles).flatMap((tile, i) => Array.from(stages, s => ({
    stage: s.id, group: s.readonly ? 'read' : 'write', dynamicOffset: tile.dynamicOffset,
    ...(expectAdmission ? { offset: depths.indexOf(s.workgroupsZ ?? 1) * 6 * 12 + i * 12 }
      : { size: [tile.workgroupsX, tile.workgroupsY, s.workgroupsZ ?? 1] }),
  })));
  assert.deepEqual(dispatches, expected);
  assert.deepEqual(tokenDepths, expectAdmission ? Array.from(expectedPlan.tiles).flatMap((_, i) =>
    Array.from(stages, s => [i, s.workgroupsZ ?? 1])) : []);
  if (expectAdmission) assert.equal(events.at(-1), 'finish');
  transport.dispose(); assert.ok(buffers.every(b => b.destroys === 1));
}

for (const primaryWater of [false, true]) for (const cloudTransport of [false, true])
  for (const glassSkyStage of primaryWater ? [false] : [false, true]) {
    test(`real ${primaryWater ? 'full-water' : 'dry'} ${cloudTransport ? 'cloud' : 'clear'} sky=${glassSkyStage} admits all actual Z banks`, () => {
      const params = { maxSpheres: 32, worldGeometry: true, primaryWater, cloudTransport, glassSkyStage };
      const stages = manifest.getGlassTransportStages(params);
      const graph = manifest.buildGlassTransportWGSL(ray, params);
      assert.ok(stages.some(s => (s.workgroupsZ ?? 1) > 1), 'Regression requires actual nonunit stages');
      for (const stage of stages) assert.ok(runtime.dispatchDepths.includes(stage.workgroupsZ ?? 1), stage.id);
      exercise(stages, graph.manifest.bytesPerPixel, runtime.dispatchDepths, true);
      // This is the old unit-only bug: missing real banks MUST retain original work,
      // and MUST NOT be counted as an active optimization via a preparation call.
      exercise(stages, graph.manifest.bytesPerPixel, [1], false);
      assert.equal(compiled.length, 2, 'Profile scheduling must not recompile prepared demand pipelines');
    });
  }

test('manifest rejects inadmissible full-water sky variant rather than substituting a dry schedule', () => {
  assert.throws(() => manifest.getGlassTransportStages({ primaryWater: true, glassSkyStage: true }), /primaryWater=false/);
});

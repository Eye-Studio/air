import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function run(search, label = 'glossy') {
  const events = [], labels = [];
  const tiles = [
    { dynamicOffset: 0, workgroupsX: 2, workgroupsY: 2 },
    { dynamicOffset: 256, workgroupsX: 1, workgroupsY: 2 },
    { dynamicOffset: 512, workgroupsX: 1, workgroupsY: 1 },
  ];
  const plan = { width: 19, height: 17, scratchBytes: 1024, parameterBytes: 768, tiles };
  const context = { window: { EngineGlassTransportPlan: {
    createPlan() { return plan; }, packParameters() { return new Uint8Array(768); },
  } }, location: { search }, URLSearchParams, GPUBufferUsage: { STORAGE: 1, UNIFORM: 2 } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../rhi/webgpu-glass-transport.js', import.meta.url), 'utf8'), context);
  let buffers = 0;
  const device = {
    limits: { maxComputeWorkgroupsPerDimension: 65535 },
    createBuffer() { buffers++; return { getMappedRange() { return new ArrayBuffer(768); }, unmap() {}, destroy() {} }; },
    createBindGroup({ layout }) { return layout; },
  };
  const stages = ['prepare', 'expand', 'lighting', 'compose'].map(id => ({ id, readonly: id === 'compose', workgroupsZ: id === 'lighting' ? 12 : 1 }));
  const rhi = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({ device,
    layouts: { read: 'read', write: 'write' }, stages, label, recordStride: 5344,
    targetWidth: 19, targetHeight: 17 });
  let open = 0, ended = 0;
  const encoder = { beginComputePass({ label }) {
    assert.equal(open, 0); open++; labels.push(label);
    return {
      setPipeline(p) { events.push(['pipeline', p]); },
      setBindGroup(slot, group, offsets) { events.push(['group', slot, group, offsets ? Array.from(offsets) : null]); },
      dispatchWorkgroups(...dimensions) { events.push(['dispatch', ...dimensions]); },
      end() { assert.equal(open, 1); open--; ended++; },
    };
  } };
  const pipelines = Object.fromEntries(stages.map(s => [s.id, s.id]));
  rhi.encode(encoder, pipelines, 'scene', 'effects', 19, 17, 0);
  assert.equal(open, 0);
  assert.equal(ended, labels.length);
  assert.equal(buffers, 2);
  rhi.dispose();
  return { events, labels };
}

test('stage timing is opt-in for exactly one transport group', () => {
  for (const query of ['', '?gpuStagePerf=glossy', '?framePerf=1&gpuStagePerf=glossy', '?gpuPassPerf=1&gpuStagePerf=glossy']) {
    assert.deepEqual(run(query).labels, ['glossy-tiled-light-transport']);
  }
  assert.deepEqual(run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=glossy', 'glass').labels,
    ['glass-tiled-light-transport']);
});

test('stage diagnostic preserves every tile dispatch, binding, depth and dependency order', () => {
  const baseline = run('');
  const split = run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=glossy');
  assert.deepEqual(split.events, baseline.events);
  assert.deepEqual(split.labels, Array.from({ length: 3 }, () =>
    ['prepare', 'expand', 'lighting', 'compose'].map(id => `glossy-stage-${id}`)).flat());
});

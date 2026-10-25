import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function run(search, kind = 'direct', useGlassManifest = false) {
  const context = { window: {}, URLSearchParams, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  if (search !== undefined) context.location = { search };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  }
  const buffers = [];
  const passes = [];
  const dispatches = [];
  const device = {
    limits: {},
    createBuffer(descriptor) {
      const buffer = { data: new ArrayBuffer(descriptor.size), destroyed: false,
        getMappedRange() { return this.data; }, unmap() {}, destroy() { this.destroyed = true; } };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) { return descriptor; },
  };
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-pass-manifest.js', import.meta.url), 'utf8'), context);
  const stages = useGlassManifest ? context.window.EngineRayPassManifest.GLASS_TRANSPORT_STAGES
    : ['Prepare', 'Lighting', 'Compose'].map(n => ({ id: kind + n, readonly: n === 'Compose', workgroupsZ: n === 'Lighting' ? 4 : 1 }));
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({
    device, layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: kind,
  });
  const pipelines = Object.fromEntries(stages.map(s => [s.id, s.id]));
  const encoder = {
    beginComputePass(descriptor) {
      assert.ok(!passes.length || passes.at(-1).ended);
      const pass = { label: descriptor.label, ended: false, pipeline: null, groups: [],
        setPipeline(p) { this.pipeline = p; },
        setBindGroup(i, ...args) { this.groups[i] = args; },
        dispatchWorkgroups(...size) {
          const group = this.groups[2];
          dispatches.push({ pipeline: this.pipeline, size, offset: group[1][0], layout: group[0].layout });
        },
        end() { assert.equal(this.ended, false); this.ended = true; },
      };
      passes.push(pass);
      return pass;
    },
  };
  transport.encode(encoder, pipelines, 'scene', 'effects', 257, 129, 0);
  assert.ok(passes.every(p => p.ended));
  assert.equal(buffers.some(b => b.destroyed), false);
  const commands = JSON.parse(JSON.stringify(dispatches));
  transport.dispose();
  assert.ok(buffers.every(b => b.destroyed));
  return { passes, commands };
}

test('stage diagnostics preserve all tile offsets, depths, readonly layouts and ordering', () => {
  const ordinary = run('');
  const diagnostic = run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct');
  assert.equal(ordinary.passes.length, 1);
  assert.equal(ordinary.passes[0].label, 'direct-tiled-light-transport');
  assert.equal(diagnostic.passes.length, 18);
  assert.deepEqual(diagnostic.commands, ordinary.commands);
  assert.deepEqual(diagnostic.passes.map(p => p.label), Array.from({ length: 18 }, (_, i) =>
    'direct-stage-' + ['directPrepare', 'directLighting', 'directCompose'][i % 3]));
});

test('missing, incomplete or different transport flags keep the ordinary single pass', () => {
  for (const query of [undefined, '', '?gpuStagePerf=direct', '?framePerf=1&gpuStagePerf=direct',
    '?gpuPassPerf=1&gpuStagePerf=direct', '?framePerf=1&gpuPassPerf=1&gpuStagePerf=glass']) {
    assert.equal(run(query).passes.length, 1);
  }
  assert.equal(run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct', 'glass').passes.length, 1);
});

test('glass diagnostics preserve the actual five-stage manifest and scratch reuse', () => {
  const ordinary = run('', 'glass', true);
  const diagnostic = run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=glass', 'glass', true);
  const names = ['glassPrepare', 'glassExpand', 'glassLighting', 'glassSolarLighting', 'glassCompose'];
  assert.equal(ordinary.passes.length, 1);
  assert.equal(ordinary.passes[0].label, 'glass-tiled-light-transport');
  assert.equal(diagnostic.passes.length, 30);
  assert.deepEqual(diagnostic.commands, ordinary.commands);
  assert.deepEqual(diagnostic.passes.map(p => p.label), Array.from({ length: 30 }, (_, i) =>
    'glass-stage-' + names[i % 5]));
  for (let tile = 0; tile < 6; tile++) {
    const commands = diagnostic.commands.slice(tile * 5, tile * 5 + 5);
    assert.deepEqual(commands.map(c => c.pipeline), names);
    assert.ok(commands.every(c => c.offset === commands[0].offset));
    assert.deepEqual(commands.map(c => c.size[2]), [1, 1, 12, 12, 1]);
    assert.deepEqual(commands.map(c => c.layout), ['write', 'write', 'write', 'write', 'read']);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

function run(search, kind = 'direct', useGlassManifest = false, repeatViews = false, profileSequence = null) {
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
  const stages = useGlassManifest ? context.window.EngineRayPassManifest[`${kind.toUpperCase()}_TRANSPORT_STAGES`]
    : ['Prepare', 'Lighting', 'Compose'].map(n => ({ id: kind + n, readonly: n === 'Compose', workgroupsZ: n === 'Lighting' ? 4 : 1 }));
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({
    device, layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: kind,
  });
  const pipelines = Object.fromEntries(stages.map(s => [s.id, s.id]));
  let expectedScene = 'scene';
  let expectedEffects = 'effects';
  const encoder = {
    beginComputePass(descriptor) {
      assert.ok(!passes.length || passes.at(-1).ended);
      const pass = { label: descriptor.label, ended: false, pipeline: null, groups: [],
        setPipeline(p) { this.pipeline = p; },
        bindings: [0, 0, 0],
        setBindGroup(i, ...args) { this.groups[i] = args; this.bindings[i]++; },
        dispatchWorkgroups(...size) {
          const group = this.groups[2];
          assert.equal(this.groups[0][0], expectedScene);
          assert.equal(this.groups[1][0], expectedEffects);
          dispatches.push({ pipeline: this.pipeline, size, offset: group[1][0], layout: group[0].layout });
        },
        end() { assert.equal(this.ended, false); this.ended = true; },
      };
      passes.push(pass);
      return pass;
    },
  };
  for (const mode of profileSequence ?? [null]) {
    transport.encode(encoder, pipelines, 'scene', 'effects', 257, 129, 0, mode);
  }
  if (repeatViews) {
    expectedScene = 'other-scene'; expectedEffects = 'other-effects';
    transport.encode(encoder, pipelines, expectedScene, expectedEffects, 129, 65, 1);
    expectedScene = 'scene'; expectedEffects = 'effects';
    transport.encode(encoder, pipelines, expectedScene, expectedEffects, 257, 129, 0);
  }
  assert.ok(passes.every(p => p.ended));
  assert.equal(buffers.some(b => b.destroyed), false);
  const commands = JSON.parse(JSON.stringify(dispatches));
  transport.dispose();
  assert.ok(buffers.every(b => b.destroyed));
  return { passes, commands, bufferCount: buffers.length };
}

test('same transport switches grouped/split/grouped without changing commands or buffers', () => {
  const baseline = run('', 'specular');
  const toggled = run('', 'specular', false, false, [false, true, false]);
  assert.equal(toggled.bufferCount, baseline.bufferCount);
  assert.equal(toggled.passes.length, 20);
  assert.equal(toggled.passes[0].label, 'specular-tiled-light-transport');
  assert.equal(toggled.passes.at(-1).label, 'specular-tiled-light-transport');
  for (let i = 0; i < 3; i++) assert.deepEqual(toggled.commands.slice(i * 18, (i + 1) * 18), baseline.commands);
  assert.equal(run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=specular', 'specular', false, false, [false]).passes.length, 1);
  for (const value of [0, 1, 'true', {}]) assert.throws(() => run('', 'specular', false, false, [value]), /Invalid stage profiling override/);
});

test('actual specular manifest preserves four stages during live scheduling switches', () => {
  const baseline = run('', 'specular', true);
  const toggled = run('', 'specular', true, false, [false, true, false]);
  assert.equal(toggled.bufferCount, baseline.bufferCount);
  assert.equal(toggled.passes.length, 26);
  for (let i = 0; i < 3; i++) assert.deepEqual(toggled.commands.slice(i * 24, (i + 1) * 24), baseline.commands);
  assert.deepEqual(toggled.commands.slice(0, 4).map(c => c.pipeline),
    ['specularPrepare', 'specularExpand', 'specularLighting', 'specularCompose']);
});

test('actual direct manifest preserves all stages, depths and readonly modes', () => {
  const baseline = run('', 'direct', true);
  const toggled = run('', 'direct', true, false, [false, true, false]);
  assert.equal(toggled.bufferCount, baseline.bufferCount);
  assert.equal(toggled.passes.length, 20);
  for (let i = 0; i < 3; i++) assert.deepEqual(toggled.commands.slice(i * 18, (i + 1) * 18), baseline.commands);
  assert.deepEqual(toggled.commands.slice(0, 3).map(c => c.pipeline),
    ['directPrepare', 'directLighting', 'directCompose']);
  assert.deepEqual(toggled.commands.slice(0, 3).map(c => c.layout), ['write', 'write', 'read']);
  assert.ok(toggled.commands.every(c => c.size[2] === 1));
});

test('actual diagnostic controls expose selected mode and disappear without GPU timing', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const source = app.slice(app.indexOf('function setupSpecularStageProfileSwitcher()'), app.indexOf('async function syncCharacterMeshToRHI()'));
  const document = new JSDOM('').window.document;
  const modes = [];
  const context = { document, framePerf: true, rhi: {
    specularStageProfiling: false, specularStageProfilingAvailable: true,
    setSpecularStageProfiling(mode) { this.specularStageProfiling = mode; modes.push(mode); },
  } };
  vm.createContext(context); vm.runInContext(source, context);
  context.setupSpecularStageProfileSwitcher();
  const buttons = [...document.querySelectorAll('button')];
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
  for (const index of [1, 0, 1]) {
    buttons[index].click();
    assert.equal(buttons[index].getAttribute('aria-pressed'), 'true');
    assert.equal(buttons[1 - index].getAttribute('aria-pressed'), 'false');
  }
  assert.deepEqual(modes, [true, false, true]);
  context.setupSpecularStageProfileSwitcher();
  assert.equal(document.querySelectorAll('#specularStageProfileAB').length, 1);
  context.framePerf = false; context.setupSpecularStageProfileSwitcher();
  assert.equal(document.querySelectorAll('button').length, 0);
  context.framePerf = true;
  context.rhi.specularStageProfilingAvailable = false;
  context.setupSpecularStageProfileSwitcher();
  assert.equal(document.querySelectorAll('button').length, 0);
});

test('actual RHI setter rejects non-diagnostic, disposed and recording states', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const methods = source.slice(source.indexOf('get specularStageProfilingAvailable()'), source.indexOf('get characterGpuRefit()'));
  const context = { wantSpecularStageTiming: true, canTimestamp: true, disposed: false, encoder: null, specularStageProfiling: false, directStageProfiling: false };
  vm.createContext(context); vm.runInContext('rhi = ({' + methods + '});', context);
  context.rhi.setSpecularStageProfiling(true);
  assert.equal(context.rhi.specularStageProfiling, true);
  for (const mode of [0, 1, 'true', null]) assert.throws(() => context.rhi.setSpecularStageProfiling(mode), /idle diagnostic RHI/);
  for (const [key, value] of [['wantSpecularStageTiming', false], ['canTimestamp', false], ['disposed', true], ['encoder', {}]]) {
    const previous = context[key]; context[key] = value;
    assert.throws(() => context.rhi.setSpecularStageProfiling(false), /idle diagnostic RHI/);
    assert.equal(context.rhi.specularStageProfiling, true);
    context[key] = previous;
  }
  context.rhi.setSpecularStageProfiling(false);
  assert.equal(context.rhi.specularStageProfiling, false);
});

test('direct controls are independent and reuse shared diagnostic UI', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const source = app.slice(app.indexOf('function setupSpecularStageProfileSwitcher()'), app.indexOf('async function syncCharacterMeshToRHI()'));
  const document = new JSDOM('').window.document;
  const context = { document, framePerf: true, rhi: {
    specularStageProfiling: false, specularStageProfilingAvailable: true,
    directStageProfiling: false, directStageProfilingAvailable: true,
    setSpecularStageProfiling(mode) { this.specularStageProfiling = mode; },
    setDirectStageProfiling(mode) { this.directStageProfiling = mode; },
  } };
  vm.createContext(context); vm.runInContext(source, context);
  context.setupSpecularStageProfileSwitcher();
  const direct = document.getElementById('directStageProfileAB');
  assert.equal(direct.getAttribute('aria-label'), 'Direct scheduling diagnostics');
  direct.querySelectorAll('button')[1].click();
  assert.equal(context.rhi.directStageProfiling, true);
  assert.equal(context.rhi.specularStageProfiling, false);
  assert.equal(direct.querySelectorAll('button')[1].getAttribute('aria-pressed'), 'true');
  context.setupSpecularStageProfileSwitcher();
  assert.equal(document.querySelectorAll('#directStageProfileAB').length, 1);
  context.rhi.directStageProfilingAvailable = false;
  context.setupSpecularStageProfileSwitcher();
  assert.equal(document.getElementById('directStageProfileAB'), null);
  assert.ok(document.getElementById('specularStageProfileAB'));
});

test('direct setter preserves state when recording, unavailable, disposed or invalid', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const methods = source.slice(source.indexOf('get directStageProfilingAvailable()'), source.indexOf('get characterGpuRefit()'));
  const context = { wantSpecularStageTiming: true, canTimestamp: true, disposed: false, encoder: null, directStageProfiling: false };
  vm.createContext(context); vm.runInContext('rhi = ({' + methods + '});', context);
  context.rhi.setDirectStageProfiling(true);
  for (const mode of [0, 1, 'true', null]) assert.throws(() => context.rhi.setDirectStageProfiling(mode), /idle diagnostic RHI/);
  for (const [key, value] of [['wantSpecularStageTiming', false], ['canTimestamp', false], ['disposed', true], ['encoder', {}]]) {
    const previous = context[key]; context[key] = value;
    assert.throws(() => context.rhi.setDirectStageProfiling(false), /idle diagnostic RHI/);
    assert.equal(context.rhi.directStageProfiling, true);
    context[key] = previous;
  }
  context.rhi.setDirectStageProfiling(false);
  assert.equal(context.rhi.directStageProfiling, false);
});

test('direct live override preserves commands and frame-target forwarding', () => {
  const ordinary = run('', 'direct');
  const switched = run('', 'direct', false, false, [false, true, false]);
  assert.equal(switched.bufferCount, ordinary.bufferCount);
  for (let i = 0; i < 3; i++) assert.deepEqual(switched.commands.slice(i * 18, (i + 1) * 18), ordinary.commands);
  const source = readFileSync(new URL('../rhi/webgpu-frame-targets.js', import.meta.url), 'utf8');
  assert.match(source, /directTransport\.encode\([\s\S]*?currentViewSlot, proPassOptions\.directStageProfiling \?\? null\)/);
});

test('actual RHI initial selection requires both diagnostic flags', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const selection = source.slice(source.indexOf('const stageParams ='), source.indexOf('const canTimestamp ='));
  for (const [search, frameTiming, expected] of [
    ['?gpuStagePerf=specular', false, false],
    ['?framePerf=1&gpuStagePerf=specular', true, false],
    ['?gpuPassPerf=1&gpuStagePerf=specular', false, false],
    ['?framePerf=1&gpuPassPerf=1', true, false],
    ['?framePerf=1&gpuPassPerf=1&gpuStagePerf=specular', true, true],
  ]) {
    const context = { window: { location: { search } }, URLSearchParams, wantGpuTiming: frameTiming };
    vm.createContext(context);
    vm.runInContext(selection + '\nselected = specularStageProfiling;', context);
    assert.equal(context.selected, expected);
  }
});

test('direct initial selection requires both flags and does not select specular', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const selection = source.slice(source.indexOf('const stageParams ='), source.indexOf('const canTimestamp ='));
  for (const [search, frameTiming, expected] of [
    ['?gpuStagePerf=direct', false, false],
    ['?framePerf=1&gpuStagePerf=direct', true, false],
    ['?gpuPassPerf=1&gpuStagePerf=direct', false, false],
    ['?framePerf=1&gpuPassPerf=1', true, false],
    ['?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct', true, true],
  ]) {
    const context = { window: { location: { search } }, URLSearchParams, wantGpuTiming: frameTiming };
    vm.createContext(context);
    vm.runInContext(selection + '\nselected = directStageProfiling; specular = specularStageProfiling;', context);
    assert.equal(context.selected, expected);
    assert.equal(context.specular, false);
  }
});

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

test('glass diagnostics preserve the actual four-stage manifest and scratch reuse', () => {
  const ordinary = run('', 'glass', true);
  const diagnostic = run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=glass', 'glass', true);
  const names = ['glassPrepare', 'glassExpand', 'glassLighting', 'glassCompose'];
  assert.equal(ordinary.passes.length, 1);
  assert.equal(ordinary.passes[0].label, 'glass-tiled-light-transport');
  assert.equal(diagnostic.passes.length, 24);
  assert.deepEqual(ordinary.passes[0].bindings, [1, 1, 12]);
  assert.ok(diagnostic.passes.every(pass => pass.bindings.every(count => count === 1)));
  assert.deepEqual(diagnostic.commands, ordinary.commands);
  assert.deepEqual(diagnostic.passes.map(p => p.label), Array.from({ length: 24 }, (_, i) =>
    'glass-stage-' + names[i % 4]));
  for (let tile = 0; tile < 6; tile++) {
    const commands = diagnostic.commands.slice(tile * 4, tile * 4 + 4);
    assert.deepEqual(commands.map(c => c.pipeline), names);
    assert.ok(commands.every(c => c.offset === commands[0].offset));
    assert.ok(commands.every(c => c.size[2] === 1));
    assert.deepEqual(commands.map(c => c.layout), ['write', 'write', 'write', 'read']);
  }
});

test('binding reuse stays pass-local and preserves dynamic offsets on tile changes', () => {
  const ordinary = run('', 'direct', false, true);
  assert.deepEqual(ordinary.passes[0].bindings, [1, 1, 12]);
  assert.deepEqual(ordinary.passes[1].bindings, [1, 1, 4]);
  assert.deepEqual(ordinary.passes[2].bindings, [1, 1, 12]);
  assert.equal(ordinary.commands.length, 42);
  assert.equal(new Set(ordinary.commands.map(command => command.offset)).size, 6);
  assert.deepEqual(ordinary.commands.slice(0, 18), ordinary.commands.slice(-18));
  const diagnostic = run('?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct', 'direct', false, true);
  assert.deepEqual(ordinary.commands, diagnostic.commands);
  const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  assert.match(source, /bindGroupLayouts: \[sceneBindGroupLayout, layoutForPass\(passId\)/);
  assert.match(source, /PASS_LAYOUT_KEY\[owner\] \|\| owner/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import {
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES,
  FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT,
  FLOOR_FILM_PACKET_BYTES,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import { createMassCapSideWGSL } from '../engine/water/mass-cap-side-source.mjs';

function capReaderSource() {
  return ['liquid-mass-cap', 'liquid-mass-cap-ray']
    .map((name) => readFileSync(new URL(`../shaders/compute/${name}.wgsl`, import.meta.url), 'utf8'))
    .join('\n')
    + `\n${createMassCapSideWGSL()}\n${createComponentCapViewSource()}`;
}

function floorFilmReaderSource() {
  return readFileSync(new URL('../shaders/compute/liquid-floor-film-ray.wgsl', import.meta.url), 'utf8');
}

function loadChunks() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  for (const name of ['ray-liquid.js', 'ray-liquid-sparse.js', 'glass-liquid-view.js']) {
    vm.runInContext(
      readFileSync(new URL(`../shaders/webgpu/${name}`, import.meta.url), 'utf8'),
      context,
    );
  }
  return context.window.EngineShaderChunks.webgpuRay;
}

function mockDevice() {
  const layouts = [];
  const groups = [];
  const device = {
    lost: new Promise(() => {}),
    features: { has: () => false },
    pushErrorScope() {},
    async popErrorScope() { return null; },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createShaderModule: () => ({}),
    createPipelineLayout: () => ({}),
    async createRenderPipelineAsync() { return {}; },
    createBuffer(desc) { return { ...desc, destroy() {} }; },
    createBindGroup(desc) { groups.push(desc); return desc; },
    createCommandEncoder() {
      return {
        beginRenderPass() { return { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} }; },
        finish() { return {}; },
      };
    },
    queue: { writeBuffer() {}, submit() {}, async onSubmittedWorkDone() {} },
  };
  return { device, layouts, groups };
}

const USAGE = { STORAGE: 128, UNIFORM: 64 };

test('scene optic ABI: CURRENT admission binding; QA snapshot path unchanged', () => {
  const ray = loadChunks();
  const caps = capReaderSource();
  const reader = floorFilmReaderSource();

  const qa = ray.createGlassLiquidViewWGSL({
    surfaceModel: 'sparse-geometric',
    analyticCaps: true,
    capReaderSource: caps,
    floorFilmOptics: true,
    floorFilmReaderSource: reader,
  });
  assert.match(qa, /@group\(0\) @binding\(4\) var<storage, read> floorFilmPacket/);
  assert.doesNotMatch(qa, /@binding\(5\)/);
  assert.doesNotMatch(qa, /floorFilmFieldStatus/);
  assert.doesNotMatch(qa, /GPU-only scene CURRENT admission/);

  const scene = ray.createGlassLiquidViewWGSL({
    surfaceModel: 'sparse-geometric',
    analyticCaps: true,
    capReaderSource: caps,
    floorFilmOptics: true,
    floorFilmSceneAdmission: true,
    floorFilmReaderSource: reader,
  });
  assert.match(scene, /@group\(0\) @binding\(4\) var<storage, read> floorFilmPacket/);
  assert.match(scene, /@group\(0\) @binding\(5\) var<storage, read> floorFilmFieldStatus/);
  assert.match(scene, /GPU-only scene CURRENT admission/);
  assert.match(scene, /floorFilmFieldStatus\[7\] != 1u\) \{ return 0u; \}/);
  assert.match(scene, /fn ffRayAuthenticate\(\) -> u32 \{\s*\/\/ GPU-only scene CURRENT admission/);
  // Coherent empty on stale CURRENT — not FILM_INVALID reject (0xffffffff).
  assert.doesNotMatch(scene, /floorFilmFieldStatus\[7\] != 1u\) \{ return 0xffffffffu; \}/);

  assert.throws(
    () => ray.createGlassLiquidViewWGSL({
      surfaceModel: 'sparse-geometric',
      analyticCaps: true,
      capReaderSource: caps,
      floorFilmSceneAdmission: true,
      floorFilmReaderSource: reader,
    }),
    /requires floorFilmOptics/,
  );
});

test('scene RHI bind requires packet+status; covers stale/current/empty/reset entry shapes', async () => {
  const m = mockDevice();
  const field = { size: 1024, usage: USAGE.STORAGE };
  const status = { size: 32, usage: USAGE.STORAGE };
  const components = { size: 8194 * 16, usage: USAGE.STORAGE };
  const film = { size: FLOOR_FILM_PACKET_BYTES, usage: USAGE.STORAGE };
  // Distinct status buffers stand in for CURRENT=0/1/empty/reset host handoff.
  const stale = { size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES, usage: USAGE.STORAGE, label: 'stale-CURRENT0' };
  const current = { size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES, usage: USAGE.STORAGE, label: 'current-CURRENT1' };
  const empty = { size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES, usage: USAGE.STORAGE, label: 'empty-seed' };
  const reset = { size: FLOOR_FILM_DEPOSIT_FIELD_STATUS_BYTES, usage: USAGE.STORAGE, label: 'upload-reset' };
  assert.equal(FLOOR_FILM_DEPOSIT_FIELD_STATUS_CURRENT, 7);

  await assert.rejects(
    () => createGlassLiquidView(m.device, field, '', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric', analyticCaps: true, status, components,
      sceneFloorFilmPacket: film,
    }),
    /packet and deposit-field status/,
  );
  await assert.rejects(
    () => createGlassLiquidView(m.device, field, '', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric', analyticCaps: true, status, components,
      sceneFloorFilmFieldStatus: stale,
    }),
    /packet and deposit-field status/,
  );

  for (const filmStatus of [stale, current, empty, reset]) {
    const view = await createGlassLiquidView(m.device, field, '', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric',
      analyticCaps: true,
      status,
      components,
      sceneFloorFilmPacket: film,
      sceneFloorFilmFieldStatus: filmStatus,
    });
    assert.ok(view);
    await view.dispose();
  }

  const last = m.layouts.at(-1);
  assert.equal(last.entries.length, 6);
  assert.equal(last.entries[4].binding, 4);
  assert.equal(last.entries[4].buffer.minBindingSize, 64);
  assert.equal(last.entries[5].binding, 5);
  assert.equal(last.entries[5].buffer.minBindingSize, 32);
  const lastGroup = m.groups.at(-1);
  assert.equal(lastGroup.entries[4].resource.buffer, film);
  assert.equal(lastGroup.entries[5].resource.buffer, reset);
});

test('browser/pour capture entry wires scene packet+status admission', () => {
  const browser = readFileSync(new URL('../env/browser/glass-liquid.mjs', import.meta.url), 'utf8');
  assert.match(browser, /floorFilmSceneAdmission:\s*true/);
  assert.match(browser, /sceneFloorFilmPacket:\s*runtime\.renderData\.floorFilmPacket/);
  assert.match(browser, /sceneFloorFilmFieldStatus:\s*runtime\.renderData\.floorFilmFieldStatus/);

  const pour = readFileSync(new URL('./glass-pour-gpu.mjs', import.meta.url), 'utf8');
  assert.match(pour, /floorFilmSceneAdmission:\s*true/);
  assert.match(pour, /sceneFloorFilmPacket:\s*runtime\.renderData\.floorFilmPacket/);
  assert.match(pour, /sceneFloorFilmFieldStatus:\s*runtime\.renderData\.floorFilmFieldStatus/);
  assert.match(pour, /no binding 4\/5/);
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || (existsSync('D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe')
    ? 'D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe'
    : (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url)))
      ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url))
      : null));

test('optional Naga: scene-admission floor-film glass embed; not GPU/visual', {
  skip: validator ? false : 'AIR_WGSL_VALIDATOR / archived wgsl-validate absent',
}, () => {
  const ray = loadChunks();
  const source = ray.createGlassLiquidViewWGSL({
    surfaceModel: 'sparse-geometric',
    analyticCaps: true,
    capReaderSource: capReaderSource(),
    floorFilmOptics: true,
    floorFilmSceneAdmission: true,
    floorFilmReaderSource: floorFilmReaderSource(),
  });
  const result = spawnSync(validator, [], {
    input: source,
    encoding: 'utf8',
    timeout: 120000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

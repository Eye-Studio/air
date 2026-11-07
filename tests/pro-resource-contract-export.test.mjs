import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const realGenerated = join(root, 'native/shaders/generated');
const ACCESS_FROM_WGSL = Object.freeze({ write: 'write-only', read: 'read-only' });

/** Rehydrate into the outer realm so assert.deepEqual works across vm contexts. */
function outerJson(value) {
  return JSON.parse(JSON.stringify(value));
}

const MINIMAL_MANIFEST = Object.freeze({
  PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'resolve', 'output'],
  PRO_RENDER_REFLECTION_ORDER: ['glass', 'specular', 'glossy', 'indirect', 'atmosphere'],
  PRO_RENDER_OPTIONAL_ORDER: ['outputDof'],
  PASSES: {},
  GLASS_TRANSPORT_STAGES: [],
  SPECULAR_TRANSPORT_STAGES: [],
  DIRECT_TRANSPORT_STAGES: [],
  GLOSSY_TRANSPORT_STAGES: [],
  buildRayPassWGSL() { return ''; },
  buildGlassTransportWGSL() { return null; },
  buildSpecularTransportWGSL() { return null; },
  buildDirectTransportWGSL() { return null; },
  buildGlossyTransportWGSL() { return null; },
});

function loadProPipelinesWithoutGpu() {
  assert.equal(globalThis.GPUShaderStage, undefined);
  const context = {
    window: {
      EngineShaderChunks: {},
      EngineRayPassManifest: { ...MINIMAL_MANIFEST },
    },
  };
  vm.createContext(context);
  assert.equal(context.GPUShaderStage, undefined);
  vm.runInContext(
    readFileSync(join(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'),
    context,
    { filename: 'rhi/webgpu-pro-pipelines.js' },
  );
  const api = context.window.EngineWebGPUProPipelines;
  assert.equal(typeof api?.getProResourceContracts, 'function');
  assert.equal(typeof api?.createWebGPUProRenderPipelines, 'function');
  return api;
}

function parseGroup1StorageTextures(wgsl) {
  const found = new Map();
  const re = /@group\(1\)\s+@binding\((\d+)\)\s+var\s+\w+\s*:\s*texture_storage_2d<(\w+)\s*,\s*(\w+)\s*>/g;
  for (const match of wgsl.matchAll(re)) {
    const binding = Number(match[1]);
    const format = match[2];
    const access = ACCESS_FROM_WGSL[match[3]];
    assert.ok(access, `unknown WGSL storage access ${match[3]}`);
    found.set(binding, { format, access });
  }
  return found;
}

function snapshotGenerated() {
  if (!existsSync(realGenerated)) return null;
  const snapshot = {};
  function visit(directory, prefix = '') {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const key = prefix + name;
      const st = statSync(path);
      snapshot[key] = st.isDirectory()
        ? { dir: true, mtimeMs: st.mtimeMs }
        : {
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        };
      if (st.isDirectory()) visit(path, `${key}/`);
    }
  }
  visit(realGenerated);
  return snapshot;
}

function assembleToTemp() {
  const outDir = mkdtempSync(join(tmpdir(), 'air-pro-resource-contract-'));
  const before = snapshotGenerated();
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  const after = snapshotGenerated();
  return { outDir, before, after, result };
}

function loadAssemblerContext() {
  const ctx = { window: { EngineShaderChunks: {}, EngineRayPassManifest: null } };
  registerWaterSecondaryGeometry(ctx.window);
  vm.createContext(ctx);
  const load = (rel) => {
    vm.runInContext(readFileSync(join(root, rel), 'utf8'), ctx, { filename: rel });
  };
  load('shaders/webgpu/post.js');
  for (const file of [
    'engine/water/wave-model.js',
    'shaders/webgpu/ray-header.js',
    'shaders/webgpu/ray-motion.js',
    'shaders/webgpu/ray-intersections.js',
    'shaders/webgpu/ray-liquid.js',
    'shaders/webgpu/ray-liquid-sparse.js',
    'shaders/webgpu/ray-character.js',
    'shaders/webgpu/ray-stars.js',
    'shaders/webgpu/ray-atmosphere.js',
    'shaders/webgpu/ray-clouds.js',
    'shaders/webgpu/ray-sky.js',
    'shaders/webgpu/ray-line-lights.js',
    'shaders/webgpu/ray-box-materials.js',
    'shaders/webgpu/ray-scene.js',
    'shaders/webgpu/ray-water.js',
    'shaders/webgpu/ray-shadow-sampling.js',
    'shaders/webgpu/ray-shadow-local.js',
    'shaders/webgpu/ray-shadow-directional.js',
    'shaders/webgpu/ray-ambient.js',
    'shaders/webgpu/ray-shading.js',
    'shaders/webgpu/ray-shading-reflection.js',
    'shaders/webgpu/ray-lens.js',
    'shaders/webgpu/ray-render.js',
    'shaders/webgpu/ray-fragment.js',
    'shaders/webgpu/ray-pro-gbuffer.js',
    'shaders/webgpu/ray-pro-effects-reflect.js',
    'shaders/webgpu/ray-pro-effects-atmos.js',
    'shaders/webgpu/ray-pro-effects.js',
    'shaders/webgpu/ray-pro-sample.js',
    'shaders/webgpu/ray-finish-tone.js',
    'shaders/webgpu/ray-finish-fast-entry.js',
    'shaders/webgpu/ray-finish-entry.js',
    'shaders/webgpu/ray-primary-entry.js',
    'shaders/webgpu/ray-shade-entry.js',
    'shaders/webgpu/ray-resolve-entry.js',
    'shaders/webgpu/ray-glass-entry.js',
    'shaders/webgpu/ray-specular-entry.js',
    'shaders/webgpu/ray-glossy-entry.js',
    'shaders/webgpu/ray-indirect-entry.js',
    'shaders/webgpu/ray-effects-atmos-entry.js',
    'shaders/webgpu/wgsl-module-selector.js',
    'shaders/webgpu/ray-glass-transport-builder.js',
    'shaders/webgpu/ray-lighting-stage-builder.js',
    'shaders/webgpu/ray-glass-tile.js',
    'shaders/webgpu/ray-specular-transport-builder.js',
    'shaders/webgpu/ray-direct-transport-builder.js',
    'shaders/webgpu/ray-glossy-transport-builder.js',
    'shaders/webgpu/ray-pass-manifest.js',
    'rhi/webgpu-pro-pipelines.js',
  ]) load(file);
  return ctx;
}

test('getProResourceContracts returns detached JSON under VM without GPUShaderStage', () => {
  const api = loadProPipelinesWithoutGpu();
  const a = api.getProResourceContracts();
  const b = api.getProResourceContracts();
  assert.equal(a.schemaVersion, 1);
  assert.equal(a.sceneGroup, 0);
  assert.equal(a.targetGroup, 1);
  assert.ok(Array.isArray(a.sceneLayout));
  assert.ok(a.passLayouts.trace === 'primary');
  assert.ok(a.layouts.primary);
  assert.ok(a.bindings.primary);
  assert.ok(Array.isArray(a.viewKeys));
  assert.notEqual(a, b);
  assert.notEqual(a.layouts, b.layouts);
  assert.notEqual(a.layouts.primary, b.layouts.primary);
  assert.notEqual(a.bindings, b.bindings);
  assert.notEqual(a.viewKeys, b.viewKeys);
  assert.notEqual(a.passLayouts, b.passLayouts);
  assert.notEqual(a.sceneLayout, b.sceneLayout);

  a.layouts.primary[0].storageTexture.format = 'poison';
  a.bindings.primary.push(99);
  a.viewKeys[0] = 'poison';
  a.passLayouts.trace = 'poison';
  a.sceneLayout[0].binding = 999;
  const c = outerJson(api.getProResourceContracts());
  assert.equal(c.layouts.primary[0].storageTexture.format, 'rgba32float');
  assert.deepEqual(c.bindings.primary, [0, 1, 2, 3]);
  assert.equal(c.viewKeys[0], 'gbufHit0View');
  assert.equal(c.passLayouts.trace, 'primary');
  assert.equal(c.sceneLayout[0].binding, 0);
  assert.equal(c.sceneLayout[0].visibility, 4);
  for (const entry of c.sceneLayout) {
    assert.equal(entry.visibility, 4);
  }
});

test('resource contract texture bindings cover every layout map and format', () => {
  const contract = outerJson(loadProPipelinesWithoutGpu().getProResourceContracts());
  const layoutKeys = Object.keys(contract.layouts).sort();
  assert.deepEqual(layoutKeys, Object.keys(contract.bindings).sort());
  for (const key of layoutKeys) {
    const entries = contract.layouts[key];
    const bindings = contract.bindings[key];
    assert.deepEqual(entries.map((e) => e.binding), bindings);
    for (const entry of entries) {
      assert.equal(entry.visibility, 4);
      if (key === 'finishReactive' && entry.binding === 8) {
        assert.deepEqual(entry.texture, { sampleType: 'float', viewDimension: '2d' });
        assert.equal(entry.storageTexture, undefined);
        continue;
      }
      assert.ok(entry.storageTexture, `${key}@${entry.binding}`);
      assert.equal(entry.storageTexture.viewDimension, '2d');
      assert.match(entry.storageTexture.access, /^(read-only|write-only)$/);
      assert.match(entry.storageTexture.format, /^rgba(16|32)float$/);
    }
  }
  for (const [passId, layoutKey] of Object.entries(contract.passLayouts)) {
    assert.ok(contract.layouts[layoutKey], `${passId} -> ${layoutKey}`);
  }
  assert.equal(contract.viewKeys.length, 10);
});

test('primary/trace layout formats match generated ray-trace WGSL declarations', () => {
  const ctx = loadAssemblerContext();
  assert.equal(ctx.GPUShaderStage, undefined);
  const contract = outerJson(ctx.window.EngineWebGPUProPipelines.getProResourceContracts());
  const ray = ctx.window.EngineShaderChunks.webgpuRay;
  const wgsl = ctx.window.EngineRayPassManifest.buildRayPassWGSL(ray, 'trace', { maxSpheres: 32 });
  const declared = parseGroup1StorageTextures(wgsl);
  const primary = contract.layouts.primary;
  assert.equal(contract.passLayouts.trace, 'primary');
  assert.ok(declared.size >= primary.length, 'trace WGSL must declare primary storage textures');
  for (const entry of primary) {
    const wgslEntry = declared.get(entry.binding);
    assert.ok(wgslEntry, `missing @group(1) @binding(${entry.binding}) in ray-trace WGSL`);
    assert.equal(wgslEntry.format, entry.storageTexture.format);
    assert.equal(wgslEntry.access, entry.storageTexture.access);
  }
});

test('assemble --out-dir writes ray-resource-contract.json without mutating real generated/', () => {
  const { outDir, before, after, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    assert.deepEqual(after, before, 'real native/shaders/generated must stay untouched');
    const contractPath = join(outDir, 'ray-resource-contract.json');
    assert.ok(existsSync(contractPath), 'ray-resource-contract.json');
    const exported = JSON.parse(readFileSync(contractPath, 'utf8'));
    assert.equal(exported.schemaVersion, 1);
    assert.equal(exported.sceneGroup, 0);
    assert.equal(exported.targetGroup, 1);
    assert.equal(exported.passLayouts.trace, 'primary');
    assert.equal(exported.layouts.primary[0].storageTexture.format, 'rgba32float');
    assert.deepEqual(exported.bindings.primary, [0, 1, 2, 3]);

    // Existing WGSL/metadata exports remain under the explicit temp out dir.
    for (const name of [
      'ray.wgsl',
      'ray-trace.wgsl',
      'ray-scene-abi.json',
      'ray-staged-manifest.json',
      'post.wgsl',
      'blit.wgsl',
    ]) {
      assert.ok(existsSync(join(outDir, name)), name);
    }

    const live = outerJson(loadProPipelinesWithoutGpu().getProResourceContracts());
    assert.deepEqual(exported, live);

    const traceWgsl = readFileSync(join(outDir, 'ray-trace.wgsl'), 'utf8');
    const declared = parseGroup1StorageTextures(traceWgsl);
    for (const entry of exported.layouts.primary) {
      const wgslEntry = declared.get(entry.binding);
      assert.ok(wgslEntry, `assembled ray-trace missing binding ${entry.binding}`);
      assert.equal(wgslEntry.format, entry.storageTexture.format);
      assert.equal(wgslEntry.access, entry.storageTexture.access);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

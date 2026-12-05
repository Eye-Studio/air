import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const USAGE = Object.freeze({ COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 });

function loadTexturesApi() {
  const window = {
    EngineShaderChunks: { webgpuMipmap: { createMipmapWGSL: () => '' } },
    EngineStaticAssets: { loadBlob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) },
  };
  const context = {
    window, GPUTextureUsage: { ...USAGE }, GPUShaderStage: { FRAGMENT: 2 }, console,
    Uint8Array, Math, Promise, Error, TypeError, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, blob: async () => new Blob() }),
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/mipmap.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-textures.js', import.meta.url), 'utf8'), context);
  return window.EngineWebGPUTextures;
}

function loadOptInGate() {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const start = source.indexOf('const FRAME_GPU_TIMING_SLOTS');
  const end = source.indexOf('window.EngineWebGPUFrameTiming');
  const context = { URLSearchParams, location: { search: '' } };
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)};globalThis.gate = bmngAtomicInactiveLayerUploadOptIn;`, context);
  return context.gate;
}

test('bmng blend pack mirrors native primary-physical scale', () => {
  const api = loadTexturesApi();
  assert.deepEqual(Array.from(api.packBmngTerrainBlend(0, 1)), [10, 0, 0, 0]);
  assert.equal(api.bmngPrimaryPhysicalFromBlend([10, 0, 0, 0]), 1);
  assert.equal(api.bmngInactivePhysicalLayer(0), 1);
});

test('atomic inactive-layer opt-in requires loopback framePerf and bmngAtomicInactiveLayer', () => {
  const gate = loadOptInGate();
  assert.equal(gate({ hostname: '127.0.0.1', search: '?framePerf=1&bmngAtomicInactiveLayer=1' }), true);
  assert.equal(gate({ hostname: 'airengine.tech', search: '?framePerf=1&bmngAtomicInactiveLayer=1' }), false);
});

test('reversible cross-level weight mirrors native endpoints and role reversal', () => {
  const api = loadTexturesApi();
  const radius = 6_371_000;
  const posting = Math.PI * radius / 512;
  const footZ7 = posting / 128;
  const footZ6 = posting / 64;
  assert.ok(Math.abs(api.reversibleCrossLevelWeight(footZ7, radius, 7, 6)) < 1e-5);
  assert.ok(Math.abs(api.reversibleCrossLevelWeight(footZ6, radius, 7, 6) - 1) < 1e-5);
});
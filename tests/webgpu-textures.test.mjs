import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const USAGE = Object.freeze({
  COPY_DST: 2,
  TEXTURE_BINDING: 4,
  RENDER_ATTACHMENT: 16,
});

function loadTexturesApi() {
  const window = {
    EngineShaderChunks: { webgpuMipmap: { createMipmapWGSL: () => '' } },
    EngineStaticAssets: {
      loadBlob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
    },
  };
  const context = {
    window,
    GPUTextureUsage: { ...USAGE },
    GPUShaderStage: { FRAGMENT: 2 },
    console,
    Uint8Array,
    Math,
    Promise,
    Error,
    TypeError,
    AbortController,
    setTimeout,
    clearTimeout,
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
  assert.ok(start >= 0 && end > start);
  const context = { URLSearchParams, location: { search: '' } };
  vm.createContext(context);
  vm.runInContext(
    `${source.slice(start, end)};globalThis.gate = bmngAtomicInactiveLayerUploadOptIn;`,
    context,
  );
  return context.gate;
}

test('bmng blend pack mirrors native primary-physical scale', () => {
  const api = loadTexturesApi();
  const idle = api.packBmngTerrainBlend(0, 0);
  const primaryOne = api.packBmngTerrainBlend(0, 1);
  assert.equal(idle[0], 0);
  assert.equal(primaryOne[0], 10);
  assert.equal(api.bmngPrimaryPhysicalFromBlend([10, 0, 0, 0]), 1);
  assert.equal(api.bmngInactivePhysicalLayer(0), 1);
  assert.equal(api.bmngInactivePhysicalLayer(1), 0);
});

test('atomic inactive-layer opt-in requires loopback framePerf and bmngAtomicInactiveLayer', () => {
  const gate = loadOptInGate();
  assert.equal(gate(null), false);
  assert.equal(gate({ hostname: 'airengine.tech', search: '?framePerf=1&bmngAtomicInactiveLayer=1' }), false);
  assert.equal(gate({ hostname: 'localhost', search: '?framePerf=1' }), false);
  assert.equal(gate({ hostname: 'localhost', search: '?bmngAtomicInactiveLayer=1' }), false);
  assert.equal(gate({ hostname: '127.0.0.1', search: '?framePerf=1&bmngAtomicInactiveLayer=1' }), true);
});

async function waitForImageryFence(tryRelease) {
  for (let i = 0; i < 200; i++) {
    if (tryRelease()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('imagery mip fence never engaged');
}

function makeImageryDevice(mipTrace) {
  let fenceResolve;
  const device = {
    limits: { maxTextureDimension2D: 4096 },
    createSampler: () => ({}),
    createTexture: (desc) => ({
      desc,
      destroyed: false,
      createView() { return {}; },
      destroy() { this.destroyed = true; },
    }),
    createBindGroup: () => ({}),
    createShaderModule: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({ bindGroupLayouts: [] }),
    createRenderPipelineAsync: () => Promise.resolve({
      layout: { bindGroupLayouts: [{}] },
    }),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setPipeline() {},
        setBindGroup() {},
        setViewport() {},
        draw() {},
        end() {},
      }),
      finish: () => ({}),
    }),
    queue: {
      copyExternalImageToTexture(_src, dst) {
        mipTrace.uploads.push(dst.origin?.z ?? 0);
      },
      writeTexture() {},
      submit() { mipTrace.submits++; },
      onSubmittedWorkDone: () => (mipTrace.holdFence
        ? new Promise((resolve) => { fenceResolve = resolve; })
        : Promise.resolve()),
    },
  };
  return {
    device,
    releaseFence: () => {
      if (!fenceResolve) return false;
      fenceResolve();
      fenceResolve = null;
      return true;
    },
  };
}

function imagerySample(bounds, tag) {
  return {
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024, tag },
    bounds,
  };
}

test('atomic upload owner alternates physical layers 0→1→0 without pre-mip clear', async () => {
  const api = loadTexturesApi();
  const mipTrace = { uploads: [], submits: 0, holdFence: false };
  const { device } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  const boundsA = { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 };
  const boundsB = { latMin: 2, latMax: 3, lonMin: 2, lonMax: 3 };
  tiles.terrainTileUniform.splice(0, 4, 9, 8, 7, 6);
  await tiles.updateSurfaceImagery(imagerySample(boundsA, 'a'));
  assert.deepEqual([...tiles.terrainTileUniform], [1, 0, 1, 0]);
  assert.equal(tiles.bmngPrimaryPhysicalLayer(), 1);
  assert.deepEqual([...tiles.bmngTerrainBlendUniform], [10, 0, 0, 0]);
  assert.deepEqual(mipTrace.uploads, [1]);
  await tiles.updateSurfaceImagery(imagerySample(boundsB, 'b'));
  assert.deepEqual([...tiles.terrainTileUniform], [3, 2, 3, 2]);
  assert.equal(tiles.bmngPrimaryPhysicalLayer(), 0);
  assert.deepEqual([...tiles.bmngTerrainBlendUniform], [0, 0, 0, 0]);
  assert.deepEqual(mipTrace.uploads, [1, 0]);
});

test('superseded atomic upload retains prior bounds; null still clears', async () => {
  const api = loadTexturesApi();
  const mipTrace = { uploads: [], submits: 0, holdFence: false };
  const { device, releaseFence } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  const prior = [11, 10, 9, 8];
  tiles.terrainTileUniform.splice(0, 4, ...prior);
  mipTrace.holdFence = true;
  const first = tiles.updateSurfaceImagery(imagerySample({ latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 }, 'first'));
  const second = tiles.updateSurfaceImagery(imagerySample({ latMin: 2, latMax: 3, lonMin: 2, lonMax: 3 }, 'second'));
  await waitForImageryFence(releaseFence);
  await assert.rejects(first, /superseded/);
  await second;
  assert.deepEqual([...tiles.terrainTileUniform], [3, 2, 3, 2]);
  await tiles.updateSurfaceImagery(null);
  assert.deepEqual([...tiles.terrainTileUniform], [0, 0, 0, 0]);
  assert.deepEqual([...tiles.bmngTerrainBlendUniform], [0, 0, 0, 0]);
});

test('stale queued null preserves bounds superseded by invalid request', async () => {
  const api = loadTexturesApi();
  const mipTrace = { uploads: [], holdFence: false };
  const { device } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  const bounds = { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 };
  await tiles.updateSurfaceImagery(imagerySample(bounds, 'pub'));
  const prior = [...tiles.terrainTileUniform];
  const staleNull = tiles.updateSurfaceImagery(null);
  const invalid = tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1, height: 1 },
    bounds: { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 },
  });
  await assert.rejects(staleNull, /superseded/);
  await assert.rejects(invalid, /dimensions\/geographic bounds/);
  assert.deepEqual([...tiles.terrainTileUniform], prior);
  await tiles.updateSurfaceImagery(null);
  assert.deepEqual([...tiles.terrainTileUniform], [0, 0, 0, 0]);
});

test('legacy default upload still clears before mip and targets layer 0', async () => {
  const api = loadTexturesApi();
  const mipTrace = { uploads: [], holdFence: false };
  const { device, releaseFence } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  tiles.terrainTileUniform.splice(0, 4, 5, 4, 3, 2);
  mipTrace.holdFence = true;
  const pending = tiles.updateSurfaceImagery(imagerySample({ latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 }, 'legacy'));
  assert.deepEqual([...tiles.terrainTileUniform], [0, 0, 0, 0]);
  await waitForImageryFence(releaseFence);
  await pending;
  assert.deepEqual(mipTrace.uploads, [0]);
  assert.deepEqual([...tiles.bmngTerrainBlendUniform], [0, 0, 0, 0]);
});

test('reversible cross-level weight mirrors native endpoints and role reversal', () => {
  const api = loadTexturesApi();
  const radius = 6_371_000;
  const posting = Math.PI * radius / 512;
  const footZ7 = posting / 128;
  const footZ6 = posting / 64;
  const wFineCoarser = api.reversibleCrossLevelWeight(footZ7, radius, 7, 6);
  const wCoarseEnd = api.reversibleCrossLevelWeight(footZ6, radius, 7, 6);
  assert.ok(Math.abs(wFineCoarser) < 1e-5);
  assert.ok(Math.abs(wCoarseEnd - 1) < 1e-5);
  const wMirroredFine = api.reversibleCrossLevelWeight(footZ7, radius, 6, 7);
  const wMirroredCoarse = api.reversibleCrossLevelWeight(footZ6, radius, 6, 7);
  assert.ok(Math.abs(wMirroredFine - 1) < 1e-5);
  assert.ok(Math.abs(wMirroredCoarse) < 1e-5);
  const packed = api.packBmngTerrainBlend(0.35, 0);
  assert.ok(Math.abs(api.bmngCrossLevelWeightFromBlend(packed) - 0.35) < 1e-6);
});

test('cross-level inactive upload retains primary bounds and publishes secondary ABI', async () => {
  const api = loadTexturesApi();
  const mipTrace = { uploads: [], holdFence: false };
  const { device } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  const primary = { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 };
  const secondary = { latMin: 0, latMax: 2, lonMin: 0, lonMax: 2 };
  await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024, tag: 'base' },
    bounds: primary,
    zoom: 6,
    sessionKey: 's:base:6',
  });
  const primaryTile = [...tiles.terrainTileUniform];
  const witness = await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024, tag: 'cross' },
    bounds: secondary,
    zoom: 7,
    primaryZoom: 6,
    bmngCrossLevelInactive: true,
    sessionKey: 's:cross:7',
  });
  assert.equal(witness.transitionId, 1);
  assert.deepEqual([...tiles.terrainTileUniform], primaryTile);
  assert.deepEqual([...tiles.bmngTerrainSecondaryBoundsUniform], [2, 0, 2, 0]);
  assert.equal(tiles.bmngPrimaryPhysicalLayer(), 1);
  assert.deepEqual(mipTrace.uploads, [1, 0]);
});

test('cross-level promotion swaps primary physical without texture copy', async () => {
  const api = loadTexturesApi();
  const radius = 6_371_000;
  const posting = Math.PI * radius / 512;
  const footFine = posting / 128;
  const footCoarse = posting / 64;
  const footMid = Math.sqrt(footFine * footCoarse);
  const mipTrace = { uploads: [], holdFence: false };
  const { device } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 },
    zoom: 6,
    sessionKey: 's:6',
  });
  const witness = await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 2, lonMin: 0, lonMax: 2 },
    zoom: 7,
    primaryZoom: 6,
    bmngCrossLevelInactive: true,
    sessionKey: 's:7',
  });
  assert.equal(witness.transitionId, 1);
  const first = tiles.finishBmngImageryTransitionFrame(footMid, radius, 1);
  const second = tiles.finishBmngImageryTransitionFrame(footMid, radius, 1);
  assert.deepEqual(first, second, 'one frame observer per serial');
  const { promoted, terminal } = tiles.finishBmngImageryTransitionFrame(footFine, radius, 2);
  assert.equal(promoted, true);
  assert.equal(terminal, 'promote');
  assert.equal(tiles.bmngPrimaryPhysicalLayer(), 0);
  assert.deepEqual([...tiles.terrainTileUniform], [2, 0, 2, 0]);
  assert.equal(tiles.bmngImageryTransitionId(), 0);
});

test('third upload rejects mid-blend overwrite of referenced standby', async () => {
  const api = loadTexturesApi();
  const radius = 6_371_000;
  const posting = Math.PI * radius / 512;
  const mipTrace = { uploads: [], holdFence: false };
  const { device } = makeImageryDevice(mipTrace);
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 },
    zoom: 7,
    sessionKey: 's:7',
  });
  await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 2, lonMin: 0, lonMax: 2 },
    zoom: 6,
    primaryZoom: 7,
    bmngCrossLevelInactive: true,
    sessionKey: 's:6',
  });
  const midFoot = Math.sqrt((posting / 128) * (posting / 64));
  tiles.finishBmngImageryTransitionFrame(midFoot, radius, 1);
  const uploadsBefore = mipTrace.uploads.length;
  await assert.rejects(tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 3, lonMin: 0, lonMax: 3 },
    zoom: 5,
    sessionKey: 's:5',
  }), /blocked during cross-level blend/);
  assert.equal(mipTrace.uploads.length, uploadsBefore);
});

test('blend reversal exposes cancel terminal once per transition frame serial', async () => {
  const api = loadTexturesApi();
  const radius = 6_371_000;
  const posting = Math.PI * radius / 512;
  const footFine = posting / 128;
  const footWide = posting / 64;
  const { device } = makeImageryDevice({ uploads: [] });
  const tiles = await api.createWebGPUSceneTextures(device, {
    surfaceImagery: true,
    bmngAtomicInactiveLayerUpload: true,
    groundTextureURL: 'x',
    nightTextureURL: 'x',
    labTextureURLs: {},
    characterTextureURLs: {},
    limitBitmapForTexture: async () => null,
  });
  await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 },
    zoom: 7,
    sessionKey: 's:7',
  });
  const witness = await tiles.updateSurfaceImagery({
    kind: 'satellite-imagery',
    image: { width: 1024, height: 1024 },
    bounds: { latMin: 0, latMax: 2, lonMin: 0, lonMax: 2 },
    zoom: 6,
    primaryZoom: 7,
    bmngCrossLevelInactive: true,
    sessionKey: 's:6',
  });
  const midFoot = Math.sqrt((posting / 128) * (posting / 64));
  tiles.finishBmngImageryTransitionFrame(midFoot, radius, 1);
  const cancel = tiles.finishBmngImageryTransitionFrame(footFine, radius, 2);
  assert.equal(cancel.terminal, 'cancel');
  assert.equal(cancel.transitionId, witness.transitionId);
  assert.equal(tiles.commitBmngImageryTransitionCancel(cancel.transitionId), witness.transitionId);
});
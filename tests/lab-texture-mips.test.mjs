import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const USAGE = Object.freeze({
  COPY_SRC: 1,
  COPY_DST: 2,
  TEXTURE_BINDING: 4,
  RENDER_ATTACHMENT: 16,
});

function mipLevelCountForSize(width, height) {
  return Math.floor(Math.log2(Math.max(width, height))) + 1;
}

function mipSizeAtLevel(width, height, level) {
  return [
    Math.max(1, Math.floor(width / (2 ** level))),
    Math.max(1, Math.floor(height / (2 ** level))),
  ];
}

function expectedMipStages(width, height) {
  const count = mipLevelCountForSize(width, height);
  const stages = [];
  for (let level = 1; level < count; level++) {
    const [w, h] = mipSizeAtLevel(width, height, level);
    stages.push({
      level,
      srcMip: level - 1,
      dstMip: level,
      width: w,
      height: h,
    });
  }
  return { count, stages };
}

function loadFactory() {
  const window = {};
  const context = {
    window,
    GPUTextureUsage: { ...USAGE },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    fetch: (...args) => globalThis.fetch(...args),
    createImageBitmap: (...args) => globalThis.createImageBitmap(...args),
    console,
    Uint8Array,
    Math,
    AbortController,setTimeout,clearTimeout,
  };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/mipmap.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-textures.js', import.meta.url), 'utf8'), context);
  return window.EngineWebGPUTextures.createWebGPUSceneTextures;
}

function makeDevice(trace) {
  let textureId = 0;
  const textures = [];
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createSampler(descriptor) {
      trace.samplers.push(descriptor);
      return { descriptor };
    },
    createShaderModule(descriptor) {
      trace.shaderModules.push(descriptor);
      return descriptor;
    },
    createBindGroupLayout(descriptor) {
      trace.bindGroupLayouts.push(descriptor);
      return descriptor;
    },
    createPipelineLayout(descriptor) {
      return descriptor;
    },
    async createRenderPipelineAsync(descriptor) {
      trace.pipelines.push(descriptor);
      return {
        ...descriptor,
        getBindGroupLayout: () => descriptor.layout.bindGroupLayouts[0],
      };
    },
    createBindGroup(descriptor) {
      const group = {
        layout: descriptor.layout,
        entries: descriptor.entries.map((entry) => ({
          binding: entry.binding,
          resource: entry.resource,
        })),
      };
      trace.bindGroups.push(group);
      return group;
    },
    createTexture(descriptor) {
      const id = ++textureId;
      const texture = {
        id,
        descriptor: { ...descriptor, size: [...descriptor.size] },
        views: [],
        createView(viewDescriptor = {}) {
          const view = {
            textureId: id,
            texture,
            baseMipLevel: viewDescriptor.baseMipLevel ?? 0,
            mipLevelCount: viewDescriptor.mipLevelCount ?? descriptor.mipLevelCount ?? 1,
            descriptor: { ...viewDescriptor },
          };
          texture.views.push(view);
          trace.views.push(view);
          return view;
        },
        destroy() {
          texture.destroyed = true;
        },
      };
      textures.push(texture);
      trace.textures.push(texture);
      return texture;
    },
    createCommandEncoder(descriptor) {
      assert.equal(trace.encoders.length, 0, 'exactly one mip encoder');
      const encoder = {
        descriptor,
        passes: [],
        finish() {
          trace.finishedEncoders.push(encoder);
          return { encoder };
        },
        beginRenderPass(passDescriptor) {
          const attachment = passDescriptor.colorAttachments[0];
          const pass = {
            label: passDescriptor.label,
            dstView: attachment.view,
            pipeline: null,
            bindGroup: null,
            viewport: null,
            draws: 0,
          };
          encoder.passes.push(pass);
          trace.passes.push(pass);
          return {
            setPipeline(pipeline) { pass.pipeline = pipeline; },
            setBindGroup(index, group) {
              assert.equal(index, 0);
              pass.bindGroup = group;
            },
            setViewport(x, y, w, h, minD, maxD) {
              pass.viewport = { x, y, w, h, minD, maxD };
            },
            draw(vertexCount) {
              assert.equal(vertexCount, 3);
              pass.draws += 1;
            },
            end() {},
          };
        },
      };
      trace.encoders.push(encoder);
      return encoder;
    },
    queue: {
      copyExternalImageToTexture(source, destination, copySize) {
        trace.uploads.push({
          kind: 'external',
          textureId: destination.texture.id,
          mipLevel: destination.mipLevel ?? 0,
          size: [...copySize],
          sourceWidth: source.source.width,
          sourceHeight: source.source.height,
        });
      },
      writeTexture(destination, data, layout, size) {
        trace.uploads.push({
          kind: 'write',
          textureId: destination.texture.id,
          mipLevel: destination.mipLevel ?? 0,
          size: [...size],
          bytes: data?.length ?? 0,
        });
      },
      submit(commandBuffers) {
        trace.submits.push(commandBuffers);
      },
      async onSubmittedWorkDone() {
        trace.workDone += 1;
      },
    },
  };
  return { device, textures };
}

async function withFetchMap(urlToBitmap, run) {
  const previousFetch = globalThis.fetch;
  const previousBitmap = globalThis.createImageBitmap;
  globalThis.fetch = async (url) => {
    if (!(url in urlToBitmap)) throw new Error(`unexpected fetch ${url}`);
    return { async blob() { return { url }; } };
  };
  globalThis.createImageBitmap = async (blob) => {
    const bitmap = urlToBitmap[blob.url];
    if (!bitmap) throw new Error(`unexpected bitmap ${blob.url}`);
    return bitmap;
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    globalThis.createImageBitmap = previousBitmap;
  }
}

test('lab material textures build real mip chains; ground/night stay single-level', async () => {
  const createWebGPUSceneTextures = loadFactory();
  const floor = { width: 7, height: 4 };
  const wall = { width: 5, height: 3 };
  const ceiling = { width: 9, height: 2 };
  const ground = { width: 64, height: 32 };
  const night = { width: 16, height: 16 };
  const floorPlan = expectedMipStages(floor.width, floor.height);
  const wallPlan = expectedMipStages(wall.width, wall.height);
  const ceilingPlan = expectedMipStages(ceiling.width, ceiling.height);

  const trace = {
    textures: [],
    views: [],
    samplers: [],
    shaderModules: [],
    bindGroupLayouts: [],
    pipelines: [],
    bindGroups: [],
    encoders: [],
    finishedEncoders: [],
    passes: [],
    uploads: [],
    submits: [],
    workDone: 0,
  };
  const { device } = makeDevice(trace);

  await withFetchMap({
    'assets/ground.jpg': ground,
    'assets/night.jpg': night,
    'assets/lab/floor.png': floor,
    'assets/lab/wall.jpg': wall,
    'assets/lab/ceiling.jpg': ceiling,
  }, async () => {
    const textures = await createWebGPUSceneTextures(device, {
      groundTextureURL: 'assets/ground.jpg',
      nightTextureURL: 'assets/night.jpg',
      labTextureURLs: {
        floor: 'assets/lab/floor.png',
        wall: 'assets/lab/wall.jpg',
        ceiling: 'assets/lab/ceiling.jpg',
      },
      characterTextureURLs: {},
      limitBitmapForTexture: async (bitmap) => bitmap,
    });
    assert.ok(textures.labFloorView);
    assert.equal(trace.workDone, 1, 'mips awaited before return');
  });

  const bySize = (w, h) => trace.textures.find((t) =>
    t.descriptor.size[0] === w && t.descriptor.size[1] === h);
  const groundTex = bySize(64, 32);
  const nightTex = bySize(16, 16);
  const floorTex = bySize(7, 4);
  const wallTex = bySize(5, 3);
  const ceilingTex = bySize(9, 2);

  assert.ok(groundTex);
  assert.ok(nightTex);
  assert.equal(groundTex.descriptor.mipLevelCount, undefined);
  assert.equal(nightTex.descriptor.mipLevelCount, undefined);
  assert.equal(floorTex.descriptor.mipLevelCount, floorPlan.count);
  assert.equal(wallTex.descriptor.mipLevelCount, wallPlan.count);
  assert.equal(ceilingTex.descriptor.mipLevelCount, ceilingPlan.count);
  assert.equal(floorPlan.count, 3);
  assert.equal(wallPlan.count, 3);
  assert.equal(ceilingPlan.count, 4);

  assert.equal(trace.pipelines.length, 1);
  assert.equal(trace.pipelines[0].layout.bindGroupLayouts.length, 1);
  assert.equal(trace.encoders.length, 1);
  assert.equal(trace.submits.length, 1);
  assert.equal(trace.submits[0].length, 1);

  const expectedPasses = [...floorPlan.stages, ...wallPlan.stages, ...ceilingPlan.stages];
  assert.equal(trace.passes.length, expectedPasses.length);

  const generatedKeys = new Set();
  for (let i = 0; i < expectedPasses.length; i++) {
    const expected = expectedPasses[i];
    const pass = trace.passes[i];
    assert.equal(pass.draws, 1, 'every mip generated once');
    assert.deepEqual(pass.viewport, {
      x: 0, y: 0, w: expected.width, h: expected.height, minD: 0, maxD: 1,
    });
    const srcEntry = pass.bindGroup.entries.find((e) => e.binding === 0);
    const srcView = srcEntry.resource;
    const dstView = pass.dstView;
    assert.equal(srcView.baseMipLevel, expected.srcMip);
    assert.equal(srcView.mipLevelCount, 1);
    assert.equal(dstView.baseMipLevel, expected.dstMip);
    assert.equal(dstView.mipLevelCount, 1);
    assert.equal(srcView.textureId, dstView.textureId);
    assert.notEqual(
      `${srcView.textureId}:${srcView.baseMipLevel}`,
      `${dstView.textureId}:${dstView.baseMipLevel}`,
      'source and destination never same subresource',
    );
    const key = `${dstView.textureId}:${dstView.baseMipLevel}`;
    assert.equal(generatedKeys.has(key), false, 'every mip generated once');
    generatedKeys.add(key);
  }

  assert.equal(generatedKeys.size, expectedPasses.length);
  assert.equal(
    [...generatedKeys].filter((k) => k.startsWith(`${floorTex.id}:`)).length,
    floorPlan.stages.length,
  );
});

test('lab placeholders stay one mip level and skip mip encode', async () => {
  const createWebGPUSceneTextures = loadFactory();
  const trace = {
    textures: [],
    views: [],
    samplers: [],
    shaderModules: [],
    bindGroupLayouts: [],
    pipelines: [],
    bindGroups: [],
    encoders: [],
    finishedEncoders: [],
    passes: [],
    uploads: [],
    submits: [],
    workDone: 0,
  };
  const { device } = makeDevice(trace);

  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    await createWebGPUSceneTextures(device, {
      groundTextureURL: 'assets/ground.jpg',
      nightTextureURL: 'assets/night.jpg',
      labTextureURLs: {
        floor: 'assets/lab/floor.png',
        wall: 'assets/lab/wall.jpg',
      },
      characterTextureURLs: {},
      limitBitmapForTexture: async (bitmap) => bitmap,
    });
  } finally {
    globalThis.fetch = previousFetch;
  }

  const placeholders = trace.textures.filter((t) =>
    t.descriptor.size[0] === 1 && t.descriptor.size[1] === 1);
  assert.ok(placeholders.length >= 3);
  for (const texture of placeholders) {
    assert.equal(texture.descriptor.mipLevelCount, undefined);
  }
  assert.equal(trace.pipelines.length, 0);
  assert.equal(trace.encoders.length, 0);
  assert.equal(trace.submits.length, 0);
  assert.equal(trace.workDone, 0);
  assert.ok(trace.uploads.some((u) => u.kind === 'write' && u.size[0] === 1));
});

test('odd rectangular extents use exact iterative mip sizes', () => {
  assert.deepEqual(expectedMipStages(7, 4), {
    count: 3,
    stages: [
      { level: 1, srcMip: 0, dstMip: 1, width: 3, height: 2 },
      { level: 2, srcMip: 1, dstMip: 2, width: 1, height: 1 },
    ],
  });
  assert.deepEqual(expectedMipStages(5, 3), {
    count: 3,
    stages: [
      { level: 1, srcMip: 0, dstMip: 1, width: 2, height: 1 },
      { level: 2, srcMip: 1, dstMip: 2, width: 1, height: 1 },
    ],
  });
  assert.deepEqual(mipSizeAtLevel(9, 2, 1), [4, 1]);
  assert.deepEqual(mipSizeAtLevel(9, 2, 2), [2, 1]);
  assert.deepEqual(mipSizeAtLevel(9, 2, 3), [1, 1]);
});

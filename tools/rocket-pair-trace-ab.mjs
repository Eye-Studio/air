// node tools/rocket-pair-trace-ab.mjs <absolute-webgpu-package-index.js> <absolute-new-output>
// Dawn: prefer node_modules/webgpu/index.js; legacy absolute .node paths use createRequire.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './helpers/half-float.mjs';
import {
  REPLICATE_COUNT,
  buildFiniteAtmosphereFrame,
  buildPadView,
  padCameraBasis,
  loadPadReliefContext,
  preflightPadContext,
} from './rocket-pair-atmosphere-ab.mjs';

/** Anchors mirrored from shaders/webgpu/point-pair-relief-source.mjs (fail closed on drift). */
const GLOBAL_RELIEF_FIELD_POINT_BLOCK = `  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let sample = globalReliefPointSample(pos);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);
    }
  }`;
const GLOBAL_RELIEF_FIELD_ACTOR_COORDINATE_REUSE = `  if (globalRelief[0] >= 3.0) {
    let parentHeight = height;
    let actorDescriptor = u32(globalRelief[15]);
    let actorFrame = globalReliefPointFrameAt(actorDescriptor);
    let actorCoordinate = pointHeightCoordinate(actorFrame, pos);
    let sample = pointHeightSample(u32(globalRelief[actorDescriptor + 2u]), actorFrame, actorCoordinate);
    height = mix(height, sample.x, sample.y);
    if (globalRelief[0] == 4.0) {
      let camera = globalReliefPointSampleAt(u32(globalRelief[u32(globalRelief[15]) + 37u]), pos);
      let last = vec2f(actorFrame.east.w, actorFrame.north.w) - vec2f(1.0);
      let moat = globalRelief[u32(globalRelief[15]) + 38u];
      let outside = min(max(max(-actorCoordinate, actorCoordinate - last), vec2f(0.0)), vec2f(moat));
      let actorMask = smoothstep(0.0, moat, length(outside));
      height += (camera.x - parentHeight) * camera.y * actorMask;
    }
  }`;

export const HARNESS_REVISION = 'rocket-glo30-trace-pair-ab-v1-dawn-schema4-actor-coordinate-qa';
export const DEFAULT_OUTPUT_ROOT = 'D:/AirBmngSeamQA/rocket-pair-trace-ab-scratch';
export const WEST_TILE_X = 2879;
export const EAST_TILE_X = 2880;
export const REGION_Y = 1072;

/** Same pad viewport stripe as tools/rocket-pair-atmosphere-ab.mjs (not full Rocket framebuffer). */
export const TARGET_W = 64;
export const TARGET_H = 8;
export const VIEW_W = 24;
export const VIEW_H = 6;
export const EYE_OFFSET = 20;
const POISON_F32 = 0x7fc00000;
const R = 6371000;

export const TRACE_ARMS = Object.freeze(['baseline', 'actor-coordinate-qa']);
export const ROCKET_DRY_TRACE_PARAMS = Object.freeze({
  maxSpheres: 32,
  worldGeometry: true,
  orbitalGeometry: false,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
  cloudTransport: false,
  proPrimarySkyMiss: true,
  reliefSourceCapability: 'point-pair-v3-v4',
});
/** WGSL Sphere = 4×vec4f; must match rhi/webgpu-scene-buffers.js sphereStrideFloats. */
export const SPHERE_WGSL_STRIDE_BYTES = 64;
export const SPHERE_STORAGE_BYTES = ROCKET_DRY_TRACE_PARAMS.maxSpheres * SPHERE_WGSL_STRIDE_BYTES;
export const TRACE_PRIMARY_HIT0_FORMAT = 'rgba32float';
export const TRACE_PRIMARY_GBUF_FORMAT = 'rgba16float';

export const SCENE_GEOMETRY_ABSENT = Object.freeze([
  'character BVH / skinned mesh uploads',
  'authored analytic spheres and box primitives',
  'staged terrain color-array tiles (1x1 white placeholder only)',
  'water packet and ring geometry',
  'browser Rocket 1097x570 render-scale-2 full framebuffer',
  'orbital/detail scene layers beyond dry pad relief',
]);

/** Coordinator-facing gaps before live trace A/B acceptance (not waivers). */
export const DISPATCH_ABI_GAPS = Object.freeze({
  missingForLiveAcceptance: [
    'Authenticated browser primary G-buffer capture at ready pair schema4 for byte oracle',
    'Scene buffer uploads matching ordinary Rocket spawn (spheres/character/terrain arrays)',
    'RHI loopback wiring for rocketTraceActorCoordinateQA (manifest flag only today)',
    'Matched viewport dimensions and coverage_sample_index cohort vs HUD export',
    'Independent CPU relief oracle crossing moat boundary for positive hit witnesses',
  ],
  providedByHarness: [
    'Exact manifest traceMain WGSL for baseline vs rocketTraceActorCoordinateQA on same schema4 packet',
    'Shared pad camera/uniform writer and verified 2879/2880 pair gpuPacket from atmosphere fixture',
    'Dawn D3D12 primary layout dispatch with alternating warmed timestamp-query samples',
    'Active-view byte compare of hit0.w depth and hit2 packed flags channel',
  ],
  syntheticResultsAreNotLiveAcceptance: true,
});

export const SCOPE =
  'Deterministic Dawn D3D12 A/B on shared traceMain only: schema4 Copernicus 2879/2880 pair packet, same pad camera, baseline vs manifest rocketTraceActorCoordinateQA WGSL, alternating warmed timestamps, exact active-pixel hit0 depth and hit2 flag-word bytes. Scene geometry listed in SCENE_GEOMETRY_ABSENT; not browser FPS or ordinary Rocket acceptance.';

export function captureArtifactKey(arm, replicate) {
  return `${arm}__r${replicate}`;
}

export function buildTraceWgsl(manifest, ray, rocketTraceActorCoordinateQA) {
  if (typeof rocketTraceActorCoordinateQA !== 'boolean') {
    throw TypeError('rocketTraceActorCoordinateQA must be boolean');
  }
  return manifest.buildRayPassWGSL(ray, 'trace', {
    ...ROCKET_DRY_TRACE_PARAMS,
    rocketTraceActorCoordinateQA,
  });
}

export function assertOnlyTraceActorCoordinateQaShaderDiff(baseline, candidate, functionRange) {
  assert.notEqual(baseline, candidate);
  assert.match(candidate, /pointPairReliefTraceActorCoordinateQA:v1/);
  const baseField = functionRange(baseline, 'globalReliefField').text;
  const candField = functionRange(candidate, 'globalReliefField').text;
  assert.equal(baseField.split(GLOBAL_RELIEF_FIELD_POINT_BLOCK).length, 2);
  assert.equal(
    candField,
    baseField.replace(GLOBAL_RELIEF_FIELD_POINT_BLOCK, GLOBAL_RELIEF_FIELD_ACTOR_COORDINATE_REUSE),
  );
  for (const name of ['traceMain', 'traceScene', 'storePrimaryHit', 'intersectGlobalReliefDistance',
    'proScreenUv', 'proCameraRay']) {
    assert.equal(functionRange(baseline, name).text, functionRange(candidate, name).text, name);
  }
}

export function isActiveTracePixel(x, y, linearIndex) {
  return x >= EYE_OFFSET && x < EYE_OFFSET + VIEW_W && y < VIEW_H && linearIndex % 2 === 0;
}

/** Depth (hit0.w) plus packed flags word (hit2.z) per active pad pixel; full vec4 bytes compared. */
export async function importDawnModule(dawnPath) {
  if (dawnPath.endsWith('.node')) {
    return createRequire(import.meta.url)(dawnPath);
  }
  return import(pathToFileURL(dawnPath).href);
}

export function sceneStorageBufferForBinding(sceneOwner, binding) {
  switch (binding) {
    case 1: return sceneOwner.sphereBuffer;
    case 6: return sceneOwner.boxBuffer;
    case 7: return sceneOwner.characterBuffer;
    case 12: return sceneOwner.lineLightBuffer;
    case 16: return sceneOwner.terrainBuffer;
    case 17: return sceneOwner.waterBuffer;
    case 18: return sceneOwner.globalReliefBuffer;
    default: return null;
  }
}

export function summarizeTraceCapture(hit0, hit2) {
  assert.equal(hit0.length, hit2.length);
  let active = 0;
  let terrainHits = 0;
  let poisoned = 0;
  let allZero = 0;
  const width = TARGET_W;
  const zeroVec = Buffer.alloc(16);
  for (let y = 0; y < TARGET_H; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!isActiveTracePixel(x, y, i)) continue;
      active++;
      const h0o = i * 16;
      let poison = false;
      for (let c = 0; c < 4; c++) {
        if (hit0.readUInt32LE(h0o + c * 4) === POISON_F32) poison = true;
      }
      if (poison) {
        poisoned++;
        continue;
      }
      if (hit0.subarray(h0o, h0o + 16).equals(zeroVec)) {
        allZero++;
        continue;
      }
      const depth = hit0.readFloatLE(h0o + 12);
      const flags = hit2.readFloatLE(h0o + 8);
      const packed = Math.round(flags);
      const gravity = Number.isFinite(flags) && Math.abs(flags - packed) < 0.05 && (packed & 1) === 1;
      if (Number.isFinite(depth) && depth > 0 && gravity) terrainHits++;
    }
  }
  return { active, terrainHits, poisoned, allZero };
}

export function assertTraceCaptureWitness(hit0, hit2) {
  const stats = summarizeTraceCapture(hit0, hit2);
  assert.ok(stats.active > 0, 'active trace pixels required');
  assert.equal(stats.poisoned, 0, 'sentinel poison captures rejected');
  assert.equal(stats.allZero, 0, 'all-zero captures rejected');
  assert.ok(stats.terrainHits > 0, 'terrain relief hits required on active pad pixels');
  return stats;
}

export function unpackTraceGbufferReadback(hit0Tight, hit2HalfTight) {
  const pixels = TARGET_W * TARGET_H;
  const hit0 = Buffer.alloc(pixels * 16);
  const hit2 = Buffer.alloc(pixels * 16);
  for (let i = 0; i < pixels; i++) {
    const f32o = i * 16;
    const f16o = i * 8;
    hit0Tight.copy(hit0, f32o, f32o, f32o + 16);
    for (let c = 0; c < 4; c++) {
      hit2.writeFloatLE(decodeHalf(hit2HalfTight.readUInt16LE(f16o + c * 2)), f32o + c * 4);
    }
  }
  return { hit0, hit2 };
}

export function compareTraceDepthAndFlagBytes(hit0Baseline, hit0Candidate, hit2Baseline, hit2Candidate) {
  assert.equal(hit0Baseline.length, hit0Candidate.length);
  assert.equal(hit2Baseline.length, hit2Candidate.length);
  let active = 0;
  let depthFlagByteDrift = 0;
  let fullHit0Drift = 0;
  let fullHit2Drift = 0;
  const width = TARGET_W;
  for (let y = 0; y < TARGET_H; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!isActiveTracePixel(x, y, i)) continue;
      active++;
      const h0o = i * 16;
      const h2o = i * 16;
      const depthBase = hit0Baseline.readFloatLE(h0o + 12);
      const depthCand = hit0Candidate.readFloatLE(h0o + 12);
      const flagsBase = hit2Baseline.readFloatLE(h2o + 8);
      const flagsCand = hit2Candidate.readFloatLE(h2o + 8);
      if (depthBase !== depthCand || flagsBase !== flagsCand) depthFlagByteDrift++;
      if (!hit0Baseline.subarray(h0o, h0o + 16).equals(hit0Candidate.subarray(h0o, h0o + 16))) fullHit0Drift++;
      if (!hit2Baseline.subarray(h2o, h2o + 16).equals(hit2Candidate.subarray(h2o, h2o + 16))) fullHit2Drift++;
    }
  }
  return { active, depthFlagByteDrift, fullHit0Drift, fullHit2Drift };
}

function assertFiniteUniform(uniformData) {
  for (let i = 0; i < uniformData.length; i++) {
    assert.ok(Number.isFinite(uniformData[i]), `uniform[${i}] must be finite`);
  }
}

async function bootstrapRoot(globals) {
  const h = await loadRayTransport('direct');
  const root = h.window;
  const scripts = ['rhi/utils.js', 'engine/character/ray-lod.js', 'engine/terrain/gpu-packet.js',
    'engine/water/gpu-packet.js', 'rhi/webgpu-scene-buffers.js', 'rhi/webgpu-uniforms.js', 'rhi/webgpu-pro-pipelines.js'];
  for (const rel of scripts) {
    vm.runInNewContext(await readFile(new URL('../' + rel, import.meta.url), 'utf8'), { ...globals, window: root, Float32Array });
  }
  return { root, h };
}

function makeSceneBindGroup(device, layout, sceneEntries, sceneOwner, uniform, whiteView, arrayView, sampler) {
  return device.createBindGroup({ layout, entries: sceneEntries.map(e => {
    const binding = e.binding;
    if (binding === 0) return { binding, resource: { buffer: uniform } };
    const sceneBuffer = sceneStorageBufferForBinding(sceneOwner, binding);
    if (sceneBuffer) return { binding, resource: { buffer: sceneBuffer } };
    if (e.buffer) {
      throw Error(`group(0) binding ${binding} missing canonical scene buffer (sphere cap ${SPHERE_STORAGE_BYTES}B)`);
    }
    if (e.sampler) return { binding, resource: sampler };
    if (binding === 5) return { binding, resource: arrayView };
    return { binding, resource: whiteView };
  }) });
}

function seedTraceGbuffer(device, textures, contract) {
  const poison = Buffer.alloc(16);
  poison.writeUInt32LE(POISON_F32, 0);
  poison.writeUInt32LE(POISON_F32, 4);
  poison.writeUInt32LE(POISON_F32, 8);
  poison.writeUInt32LE(POISON_F32, 12);
  const rowF32 = TARGET_W * 16;
  const rowF16 = TARGET_W * 8;
  const hit0 = Buffer.alloc(TARGET_W * TARGET_H * 16);
  const hit16 = Buffer.alloc(TARGET_W * TARGET_H * 8);
  for (let i = 0; i < TARGET_W * TARGET_H; i++) {
    poison.copy(hit0, i * 16);
    hit16.fill(0, i * 8, i * 8 + 6);
    hit16.writeUInt16LE(0x7e00, i * 8 + 6);
  }
  for (const [binding, tex] of textures) {
    const fmt = contract.layouts.primary.find(e => e.binding === binding)?.storageTexture?.format;
    if (fmt === 'rgba32float') {
      device.queue.writeTexture({ texture: tex }, hit0, { bytesPerRow: rowF32 }, [TARGET_W, TARGET_H]);
    } else if (fmt === 'rgba16float') {
      device.queue.writeTexture({ texture: tex }, hit16, { bytesPerRow: rowF16 }, [TARGET_W, TARGET_H]);
    }
  }
}

function writeFrameUniforms(root, device, buffer, view, frame) {
  const uniformData = new Float32Array(124);
  root.EngineWebGPUUniforms.writeWebGPUUniforms({
    device, viewCameraBasis: root.EngineRHIUtils.viewCameraBasis, uniformData, frame, view,
    buffer, terrainTileUniform: [0, 0, 0, 0], stochasticSampleTick: 1,
  });
  assertFiniteUniform(uniformData);
}

export async function run(argv) {
  const dawn = argv[0] ?? process.env.AIR_DAWN_MODULE;
  const output = argv[1] ?? DEFAULT_OUTPUT_ROOT;
  if (!dawn || !output || !isAbsolute(dawn) || !isAbsolute(output)) {
    throw Error('Absolute Dawn module and output directory required');
  }
  const worktree = fileURLToPath(new URL('..', import.meta.url));
  const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;
  if (!assetRoot) throw Error('Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root');
  const context = await loadPadReliefContext(worktree, assetRoot);
  const preflight = preflightPadContext(context);
  assert.equal(preflight.pairSchema, 4);

  await mkdir(output, { recursive: true });
  const pins = {};
  const save = async (name, b) => {
    const buf = typeof b === 'string' ? Buffer.from(b) : Buffer.from(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength ?? b.length);
    const path = join(output, name);
    if (existsSync(path)) throw Error(`Refusing to overwrite ${path}`);
    await writeFile(path, buf, { flag: 'wx' });
    pins[name] = { bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
  };

  const reliefFrame = { bodyCenter: [0, 0, 0], renderOrigin: context.pose.eyeWorld };
  const pairPacket = context.relief.pair.gpuPacket(R, reliefFrame);
  const pairPacketBuf = Buffer.from(pairPacket.buffer, pairPacket.byteOffset, pairPacket.byteLength);
  await save('preflight.json', JSON.stringify({
    harnessRevision: HARNESS_REVISION,
    scope: SCOPE,
    preflight,
    sceneGeometryAbsent: SCENE_GEOMETRY_ABSENT,
    dispatchAbiGaps: DISPATCH_ABI_GAPS,
    pairPacketWords: pairPacket.length,
    pairPacketSha256: createHash('sha256').update(pairPacketBuf).digest('hex'),
    westTile: `${WEST_TILE_X}/${REGION_Y}`,
    eastTile: `${EAST_TILE_X}/${REGION_Y}`,
    liveTraceAccepted: false,
    syntheticAccepted: false,
  }, null, 2));

  const api = await importDawnModule(dawn);
  Object.assign(globalThis, api.globals);
  const { root, h } = await bootstrapRoot(api.globals);
  const baselineWgsl = buildTraceWgsl(h.manifest, h.ray, false);
  const qaWgsl = buildTraceWgsl(h.manifest, h.ray, true);
  const baselineSha = createHash('sha256').update(baselineWgsl).digest('hex');
  const qaSha = createHash('sha256').update(qaWgsl).digest('hex');
  assertOnlyTraceActorCoordinateQaShaderDiff(baselineWgsl, qaWgsl, root.EngineWgslModuleSelector.functionRange);
  await save('trace-baseline.wgsl', baselineWgsl);
  await save('trace-actor-coordinate-qa.wgsl', qaWgsl);

  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    if (!adapter.features.has('timestamp-query')) throw Error('timestamp-query required');
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
    const owned = [];
    const errors = [];
    let scoped = false;
    let failure;
    let result;
    const own = x => (owned.push(x), x);
    const onError = e => errors.push(String(e.error?.message ?? e));
    device.addEventListener('uncapturederror', onError);
    let closing = false;
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    try {
      device.pushErrorScope('validation');
      scoped = true;
      const contract = root.EngineWebGPUProPipelines.getProResourceContracts();
      assert.equal(contract.passLayouts.trace, 'primary');
      const sceneEntries = contract.sceneLayout;
      const sceneLayout = device.createBindGroupLayout({ entries: sceneEntries });
      const targetLayout = device.createBindGroupLayout({ entries: contract.layouts.primary });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, targetLayout] });
      async function compile(code, label) {
        const module = device.createShaderModule({ code, label });
        const info = await module.getCompilationInfo();
        const compileErrors = info.messages.filter(m => m.type === 'error');
        if (compileErrors.length) throw Error(compileErrors.map(m => m.message).join('\n'));
        return device.createComputePipelineAsync({
          layout,
          compute: { module, entryPoint: 'traceMain' },
        });
      }
      const compileStarted = performance.now();
      const baselinePipeline = await compile(baselineWgsl, 'trace-baseline');
      const qaPipeline = await compile(qaWgsl, 'trace-actor-coordinate-qa');
      const compileMs = performance.now() - compileStarted;

      const white = own(device.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }));
      device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
      const terrainArray = own(device.createTexture({
        size: [1, 1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }));
      device.queue.writeTexture({ texture: terrainArray }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1, 1]);
      const sampler = device.createSampler();
      const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const textures = new Map(contract.layouts.primary.map(e => [
        e.binding,
        own(device.createTexture({ size: [TARGET_W, TARGET_H], format: e.storageTexture.format, usage })),
      ]));
      const targets = device.createBindGroup({
        layout: targetLayout,
        entries: [...textures].map(([binding, t]) => ({ binding, resource: t.createView() })),
      });
      const sceneOwner = root.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 32, globalRelief: true });
      assert.equal(sceneOwner.sphereBuffer.size, SPHERE_STORAGE_BYTES);
      owned.push({ destroy: () => sceneOwner.dispose() });
      const uniform = own(device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const sceneGroup = makeSceneBindGroup(device, sceneLayout, sceneEntries, sceneOwner, uniform,
        white.createView(), terrainArray.createView({ dimension: '2d-array' }), sampler);
      sceneOwner.uploadGlobalRelief(pairPacket);
      sceneOwner.updateGlobalReliefPointFrame(context.relief.pair.pointFrames(reliefFrame));

      const eye = context.pose.eyeWorld;
      const cameraHeight = Math.fround(Math.hypot(...eye) - R);
      const view = buildPadView(eye, padCameraBasis(eye), cameraHeight);
      const frame = buildFiniteAtmosphereFrame({ enableAtmosphere: 0 });
      writeFrameUniforms(root, device, uniform, view, frame);
      seedTraceGbuffer(device, textures, contract);

      const query = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const resolve = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }));
      const timingsByArm = Object.fromEntries(TRACE_ARMS.map(arm => [arm, []]));
      const captures = {};
      const readRowHit0 = Math.ceil(TARGET_W * 16 / 256) * 256;
      const readRowHit2 = Math.ceil(TARGET_W * 8 / 256) * 256;
      const tightRowHit0 = TARGET_W * 16;
      const tightRowHit2 = TARGET_W * 8;

      for (let replicate = 0; replicate < REPLICATE_COUNT; replicate++) {
        const arms = replicate % 2 === 0 ? [...TRACE_ARMS] : [...TRACE_ARMS].reverse();
        for (const arm of arms) {
          seedTraceGbuffer(device, textures, contract);
          const pipeline = arm === 'baseline' ? baselinePipeline : qaPipeline;
          const real = device.createCommandEncoder();
          const encoder = new Proxy(real, { get(target, key) {
            if (key === 'beginComputePass') {
              return desc => target.beginComputePass({
                ...desc,
                timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
              });
            }
            const v = Reflect.get(target, key, target);
            return typeof v === 'function' ? v.bind(target) : v;
          } });
          const pass = encoder.beginComputePass({ label: `${arm}/r${replicate}` });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, sceneGroup);
          pass.setBindGroup(1, targets);
          pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
          pass.end();
          real.resolveQuerySet(query, 0, 2, resolve, 0);
          const timing = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          real.copyBufferToBuffer(resolve, 0, timing, 0, 16);
          const read0 = own(device.createBuffer({ size: readRowHit0 * TARGET_H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          const read2 = own(device.createBuffer({ size: readRowHit2 * TARGET_H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          real.copyTextureToBuffer({ texture: textures.get(0) }, { buffer: read0, bytesPerRow: readRowHit0 }, [TARGET_W, TARGET_H]);
          real.copyTextureToBuffer({ texture: textures.get(2) }, { buffer: read2, bytesPerRow: readRowHit2 }, [TARGET_W, TARGET_H]);
          device.queue.submit([real.finish()]);
          await timing.mapAsync(GPUMapMode.READ);
          const tbuf = Buffer.from(timing.getMappedRange().slice(0));
          timing.unmap();
          const ms = Number(tbuf.readBigUInt64LE(8) - tbuf.readBigUInt64LE(0)) / 1e6;
          assert.ok(Number.isFinite(ms) && ms >= 0);
          timingsByArm[arm].push(ms);
          await read0.mapAsync(GPUMapMode.READ);
          await read2.mapAsync(GPUMapMode.READ);
          const hit0Tight = Buffer.alloc(TARGET_W * TARGET_H * 16);
          const hit2Tight = Buffer.alloc(TARGET_W * TARGET_H * 8);
          const map0 = Buffer.from(read0.getMappedRange());
          const map2 = Buffer.from(read2.getMappedRange());
          for (let y = 0; y < TARGET_H; y++) {
            map0.copy(hit0Tight, y * tightRowHit0, y * readRowHit0, y * readRowHit0 + tightRowHit0);
            map2.copy(hit2Tight, y * tightRowHit2, y * readRowHit2, y * readRowHit2 + tightRowHit2);
          }
          read0.unmap();
          read2.unmap();
          const { hit0, hit2 } = unpackTraceGbufferReadback(hit0Tight, hit2Tight);
          const key = captureArtifactKey(arm, replicate);
          captures[key] = { hit0, hit2 };
          if (replicate === REPLICATE_COUNT - 1) {
            await save(`${key}__hit0.bin`, hit0);
            await save(`${key}__hit2.bin`, hit2);
          }
        }
      }

      const baseCapture = captures[captureArtifactKey('baseline', REPLICATE_COUNT - 1)];
      const qaCapture = captures[captureArtifactKey('actor-coordinate-qa', REPLICATE_COUNT - 1)];
      assert.ok(baseCapture && qaCapture, 'final replicate captures required');
      const baselineWitness = assertTraceCaptureWitness(baseCapture.hit0, baseCapture.hit2);
      const qaWitness = assertTraceCaptureWitness(qaCapture.hit0, qaCapture.hit2);
      const byteCompare = compareTraceDepthAndFlagBytes(
        baseCapture.hit0, qaCapture.hit0, baseCapture.hit2, qaCapture.hit2);

      const validationErr = await device.popErrorScope();
      scoped = false;
      if (validationErr) throw Error(validationErr.message ?? String(validationErr));
      const median = samples => {
        const s = samples.filter(v => v != null).slice().sort((a, b) => a - b);
        if (!s.length) return null;
        return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2;
      };
      result = {
        executionPassed: true,
        harnessRevision: HARNESS_REVISION,
        adapter: adapter.info.description,
        compileMs,
        baselineShaderSha256: baselineSha,
        qaShaderSha256: qaSha,
        sceneGeometryAbsent: SCENE_GEOMETRY_ABSENT,
        dispatchAbiGaps: DISPATCH_ABI_GAPS,
        byteCompare,
        baselineWitness,
        qaWitness,
        sphereStorageBytes: SPHERE_STORAGE_BYTES,
        timingsByArm: Object.fromEntries(TRACE_ARMS.map(arm => [arm, {
          medianMs: median(timingsByArm[arm]),
          samples: timingsByArm[arm],
          warmupDiscarded: Math.min(2, Math.max(0, timingsByArm[arm].length - 2)),
        }])),
        liveTraceAccepted: false,
        syntheticAccepted: false,
        gpuDepthFlagAccepted: false,
        ordinaryAccepted: false,
        performanceAccepted: false,
        visualAccepted: false,
        errors,
      };
    } catch (e) {
      failure = e;
    }
    const cleanup = [];
    try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(String(e)); }
    if (scoped) {
      try {
        const e = await device.popErrorScope();
        if (e) cleanup.push(e.message ?? String(e));
      } catch (e) { cleanup.push(String(e)); }
    }
    for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(String(e)); }
    closing = true;
    device.destroy();
    await device.lost;
    device.removeEventListener('uncapturederror', onError);
    if (failure || cleanup.length) {
      throw new AggregateError([failure, ...cleanup].filter(Boolean), 'Rocket pair trace AB failed');
    }
    return result;
  });

  await save('report.json', JSON.stringify({ ...report, pins }, null, 2));
  return report;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => {
    console.error(e);
    process.exitCode = 1;
  });
}
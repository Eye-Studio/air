import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {join,isAbsolute,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {loadGlobalRelief} from '../engine/terrain/planet-relief-stream.mjs';
import {createPointHeightField} from '../engine/terrain/point-height-field.mjs';
import {createPointRelief,composePointReliefCamera} from '../engine/terrain/point-relief.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {decodeHalf} from './helpers/half-float.mjs';

export const HARNESS_REVISION = 'rocket-glo30-atmosphere-pair-ab-v1';
export const SCOPE = 'Exact shared atmosphereMain on verified Copernicus 2879/2880 pair vs same-position single-point-v3 actor tile + ETOPO parent; tiny deterministic controls; alternating pair/single timestamps on one D3D12 device. Not browser FPS, HDR gate, or native parity.';

const R = 6371000, RAD = Math.PI / 180;
const WEST_X = 2879, EAST_X = 2880, REGION_Y = 1072;
const PAD_LAT = 22.96875, PAD_LON = 0, MOAT_CELLS = 16;
const POISON = 0x7e00;
const W = 64, H = 8, VIEW_W = 24, VIEW_H = 6, EYE_OFFSET = 20;

const ATMOSPHERE_PARAMS = Object.freeze({
  maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false,
  lineLighting: false, globalRelief: true, cloudTransport: false, cooperativeAtmosphere: false,
  primarySkyDeferred: false, pruneStageFunctions: false,
});

export const FRAME_CONTROLS = Object.freeze([
  { id: 'resolved-on', enableAtmosphere: 1, miss: false },
  { id: 'resolved-off', enableAtmosphere: 0, miss: false },
  { id: 'miss-on', enableAtmosphere: 1, miss: true },
  { id: 'miss-off', enableAtmosphere: 0, miss: true },
]);

function tilePaths(root, x, y) {
  const base = join(resolve(root), 'regions/16', String(x), String(y));
  return { bin: base + '.bin', json: base + '.json' };
}

export function loadPointTile(root, x, y) {
  const { bin, json } = tilePaths(root, x, y);
  if (!existsSync(bin) || !existsSync(json)) throw Error(`missing tile ${x}/${y}`);
  const meta = JSON.parse(readFileSync(json, 'utf8'));
  const bytes = readFileSync(bin);
  assert.equal(bytes.length, meta.bytes, `bytes ${x}/${y}`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.sha256, `sha ${x}/${y}`);
  const blendCells = Math.min(32, (meta.width - 1) / 2);
  return { meta, bytes, field: createPointHeightField(bytes, meta, { blendCells }) };
}

function ecef(lat, lon, radius) {
  const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD);
  const sl = Math.sin(lon * RAD), cl = Math.cos(lon * RAD);
  return [radius * c * sl, radius * s, radius * c * cl].map(Math.fround);
}

export async function loadPadReliefContext(worktree, assetRoot) {
  assert.ok(assetRoot, 'point relief asset root required');
  const west = loadPointTile(assetRoot, WEST_X, REGION_Y);
  const east = loadPointTile(assetRoot, EAST_X, REGION_Y);
  const globalPath = join(worktree, 'assets/world/terrain/global');
  if (!existsSync(join(globalPath, 'relief-10min.airdem'))) throw Error('Permanent ETOPO overview absent');
  const fetch = async url => new Response(readFileSync(join(worktree, url.replace(/^\//, ''))));
  const parentPayload = await loadGlobalRelief({ radius: R, detail: { lat: PAD_LAT, lon: PAD_LON }, fetch });
  const parent = parentPayload.relief;
  const actor = createPointRelief(parent, east.field, { radius: R });
  const camera = createPointRelief(parent, west.field, { radius: R });
  const pair = composePointReliefCamera(actor, camera, { radius: R, moatCells: MOAT_CELLS });
  const single = createPointRelief(parent, east.field, { radius: R });
  const eyeWorld = ecef(PAD_LAT, PAD_LON, R + 800);
  const frameCtx = { bodyCenter: [0, 0, 0], renderOrigin: eyeWorld };
  return {
    tiles: { west: west.meta, east: east.meta },
    schemas: { pair: pair.gpuPacket(R, frameCtx)[0], single: single.gpuPacket(R, frameCtx)[0] },
    relief: { pair, single, parent },
    pose: { eyeWorld, PAD_LAT, PAD_LON },
  };
}

export function preflightPadContext(context) {
  assert.equal(context.schemas.pair, 4);
  assert.equal(context.schemas.single, 3);
  assert.equal(FRAME_CONTROLS.length, 4);
  assert.equal(new Set(FRAME_CONTROLS.map(c => c.id)).size, 4);
  const resolved = FRAME_CONTROLS.filter(c => !c.miss && c.enableAtmosphere);
  const off = FRAME_CONTROLS.filter(c => !c.enableAtmosphere);
  assert.equal(resolved.length, 1);
  assert.equal(off.length, 2);
  return { controls: FRAME_CONTROLS.length, pairSchema: context.schemas.pair, singleSchema: context.schemas.single,
    westKey: context.tiles.west.key ?? `terrain/16/${WEST_X}/${REGION_Y}`,
    eastKey: context.tiles.east.key ?? `terrain/16/${EAST_X}/${REGION_Y}` };
}

async function bootstrapRoot(globals) {
  const h = await loadRayTransport('direct'), root = h.window;
  const scripts = ['rhi/utils.js', 'engine/character/ray-lod.js', 'engine/terrain/gpu-packet.js',
    'engine/water/gpu-packet.js', 'rhi/webgpu-scene-buffers.js', 'rhi/webgpu-uniforms.js', 'rhi/webgpu-pro-pipelines.js'];
  for (const rel of scripts) vm.runInNewContext(await readFile(new URL('../' + rel, import.meta.url), 'utf8'), { ...globals, window: root });
  return { root, h };
}

function buildAtmosphereWgsl(manifest, ray, capability) {
  return manifest.buildRayPassWGSL(ray, 'atmosphere', { ...ATMOSPHERE_PARAMS, reliefSourceCapability: capability });
}

function makeSceneBindGroup(device, layout, sceneEntries, sceneOwner, uniform, whiteView, arrayView, sampler) {
  const dummy = device.createBuffer({ size: 1024, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  return device.createBindGroup({ layout, entries: sceneEntries.map(e => {
    const binding = e.binding;
    if (binding === 0) return { binding, resource: { buffer: uniform } };
    if (binding === 18) return { binding, resource: { buffer: sceneOwner.globalReliefBuffer } };
    if (binding === 16) return { binding, resource: { buffer: sceneOwner.terrainBuffer } };
    if (binding === 17) return { binding, resource: { buffer: sceneOwner.waterBuffer } };
    if (e.buffer) return { binding, resource: { buffer: dummy } };
    if (e.sampler) return { binding, resource: sampler };
    if (binding === 5) return { binding, resource: arrayView };
    return { binding, resource: whiteView };
  }) });
}

function writeFrameUniforms(root, device, buffer, view, frame) {
  const uniformData = new Float32Array(124);
  root.EngineWebGPUUniforms.writeWebGPUUniforms({
    device, viewCameraBasis: root.EngineRHIUtils.viewCameraBasis, uniformData, frame, view,
    buffer, terrainTileUniform: [0, 0, 0, 0],
  });
}

function seedTargets(device, contract, textures, control, poisonBuf) {
  const hit = new Float32Array(W * H * 4);
  const staged = new Uint16Array(W * H * 4);
  const baseT = control.miss ? -1 : 5200;
  for (let i = 0; i < W * H; i++) {
    const active = i % 2 === 0;
    hit.set([active ? baseT : -1, 0, 1, 0], i * 4);
    staged.set([0x3000, 0x3400, 0x3800, 0x3c00], i * 4);
  }
  device.queue.writeTexture({ texture: textures.get(0) }, hit, { bytesPerRow: W * 16 }, [W, H]);
  for (const b of [1, 2, 3]) device.queue.writeTexture({ texture: textures.get(b) }, staged, { bytesPerRow: W * 8 }, [W, H]);
  device.queue.writeTexture({ texture: textures.get(9) }, staged, { bytesPerRow: W * 8 }, [W, H]);
  device.queue.writeTexture({ texture: textures.get(5) }, poisonBuf, { bytesPerRow: W * 8 }, [W, H]);
}

function summarizeReadback(raw, control) {
  let active = 0, changed = 0, poisoned = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, on = x >= EYE_OFFSET && x < EYE_OFFSET + VIEW_W && y < VIEW_H && i % 2 === 0;
    if (!on) {
      for (let c = 0; c < 4; c++) if (raw.readUInt16LE(i * 8 + c * 2) === POISON) poisoned++;
      continue;
    }
    active++;
    const wrote = !raw.subarray(i * 8, i * 8 + 6).equals(Buffer.alloc(6, 0)) && raw.readUInt16LE(i * 8) !== POISON;
    if (control.enableAtmosphere && !control.miss && wrote) changed++;
    if (control.enableAtmosphere) {
      for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(decodeHalf(raw.readUInt16LE(i * 8 + c * 2))));
    }
  }
  return { active, changed, poisoned };
}

export async function run(argv) {
  const [dawn, output] = argv;
  if (!dawn || !output || !isAbsolute(dawn) || !isAbsolute(output)) throw Error('Absolute Dawn module and output required');
  const worktree = fileURLToPath(new URL('..', import.meta.url));
  const assetRoot = process.env.AIR_POINT_PAIR_UNION_ROOT;
  if (!assetRoot) throw Error('Set AIR_POINT_PAIR_UNION_ROOT to rocket-pad-point-relief root');
  const context = await loadPadReliefContext(worktree, assetRoot);
  const preflight = preflightPadContext(context);
  await mkdir(output);
  const pins = {}, save = async (name, b) => {
    b = typeof b === 'string' ? Buffer.from(b) : Buffer.from(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength ?? b.length);
    await writeFile(join(output, name), b, { flag: 'wx' });
    pins[name] = { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') };
  };
  const api = await import(pathToFileURL(dawn));
  Object.assign(globalThis, api.globals);
  const { root, h } = await bootstrapRoot(api.globals);
  const pairCode = buildAtmosphereWgsl(h.manifest, h.ray, 'point-pair-v3-v4');
  const singleCode = buildAtmosphereWgsl(h.manifest, h.ray, 'single-point-v3');
  await save('pair-atmosphere.wgsl', pairCode);
  await save('single-atmosphere.wgsl', singleCode);
  await save('preflight.json', JSON.stringify({ harnessRevision: HARNESS_REVISION, preflight, scope: SCOPE }, null, 2));
  for (const name of ['tools/rocket-pair-atmosphere-ab.mjs', 'tools/dawn-runtime-owner.mjs', 'tools/helpers/half-float.mjs']) {
    await save('source-' + name.replaceAll('/', '__'), await readFile(new URL('../' + name, import.meta.url)));
  }
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    if (!adapter.features.has('timestamp-query')) throw Error('timestamp-query required');
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'],
      requiredLimits: { maxStorageTexturesPerShaderStage: 6 } });
    const owned = [], errors = [];
    let scoped = false, failure, result;
    const own = x => (owned.push(x), x);
    const onError = e => errors.push(String(e.error.message));
    device.addEventListener('uncapturederror', onError);
    let closing = false;
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    try {
      device.pushErrorScope('validation');
      scoped = true;
      const compileStarted = performance.now();
      const contract = root.EngineWebGPUProPipelines.getProResourceContracts();
      const sceneEntries = contract.sceneLayout;
      const sceneLayout = device.createBindGroupLayout({ entries: sceneEntries });
      const targetLayout = device.createBindGroupLayout({ entries: contract.layouts.atmosphere });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, targetLayout] });
      async function compile(code, label) {
        const module = device.createShaderModule({ code, label });
        const info = await module.getCompilationInfo();
        const compileErrors = info.messages.filter(m => m.type === 'error');
        if (compileErrors.length) throw Error(compileErrors.map(m => m.message).join('\n'));
        return device.createComputePipelineAsync({ layout, compute: { module, entryPoint: 'atmosphereMain' } });
      }
      const pairPipeline = await compile(pairCode, 'pair-atmosphere');
      const singlePipeline = await compile(singleCode, 'single-atmosphere');
      const compileMs = performance.now() - compileStarted;
      const white = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
      const terrainArray = own(device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: terrainArray }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1, 1]);
      const sampler = device.createSampler();
      const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const textures = new Map(contract.layouts.atmosphere.map(e => [e.binding, own(device.createTexture({ size: [W, H], format: e.storageTexture.format, usage }))]));
      const targets = device.createBindGroup({ layout: targetLayout, entries: [...textures].map(([binding, t]) => ({ binding, resource: t.createView() })) });
      const sceneOwner = root.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 32, globalRelief: true });
      owned.push({ destroy: () => sceneOwner.dispose() });
      const uniform = own(device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const sceneGroupStatic = makeSceneBindGroup(device, sceneLayout, sceneEntries, sceneOwner, uniform,
        white.createView(), terrainArray.createView({ dimension: '2d-array' }), sampler);
      const poison = new Uint16Array(W * H * 4).fill(POISON);
      const eye = context.pose.eyeWorld;
      const radial = eye.map(v => v / Math.hypot(...eye));
      let east = [0, 1, 0].map((_, i, u) => u[1] * radial[2] - u[2] * radial[1]);
      if (Math.hypot(...east) < 1e-8) east = [1, 0, 0];
      east = east.map(v => v / Math.hypot(...east));
      const north = east.map((_, i) => radial[(i + 2) % 3] * east[(i + 1) % 3] - radial[(i + 1) % 3] * east[(i + 2) % 3]);
      const view = {
        resolutionWidth: W, resolutionHeight: H, eyeOffsetX: EYE_OFFSET,
        bodyCenter: { x: 0, y: 0, z: 0 }, renderOrigin: { x: eye[0], y: eye[1], z: eye[2] },
        camPos: { x: 0, y: 0, z: 0 }, camYaw: 0, camPitch: 0, camRoll: 0,
        camForward: { x: -radial[0], y: -radial[1], z: -radial[2] },
        camRight: { x: east[0], y: east[1], z: east[2] },
        camUp: { x: north[0], y: north[1], z: north[2] }, coverageSampleIndex: 0,
      };
      const frame = {
        time: 0, fov: 60, aperture: 0, focusDist: 100, enableSun: 1, sunIntensity: 36,
        sunDir: { x: 0, y: 0, z: -1 }, sunAngularRadius: 0.00465, enableAtmosphere: 1,
        atmosphereDensity: 1, atmosphereThickness: 100, atmosphereColor: { r: 1, g: 1, b: 1 },
        gravityBodyRadius: R, lightColor: { r: 1, g: 1, b: 1 }, exposure: 1, frameAlpha: 1,
        cloudLayer: { enabled: false }, params0: { z: 2 },
      };
      const query = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const resolve = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }));
      const timings = { pair: [], single: [] };
      const captures = {};
      const order = ['pair', 'single'];
      for (const control of FRAME_CONTROLS) {
        frame.enableAtmosphere = control.enableAtmosphere;
        writeFrameUniforms(root, device, uniform, view, frame);
        seedTargets(device, contract, textures, control, poison);
        for (let round = 0; round < 4; round++) {
          const arm = order[round % 2];
          const relief = arm === 'pair' ? context.relief.pair : context.relief.single;
          sceneOwner.uploadGlobalRelief(relief.gpuPacket(R, { bodyCenter: [0, 0, 0], renderOrigin: eye }));
          sceneOwner.updateGlobalReliefPointFrame(relief.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: eye }));
          const pipeline = arm === 'pair' ? pairPipeline : singlePipeline;
          const real = device.createCommandEncoder();
          const encoder = new Proxy(real, { get(target, key) {
            if (key === 'beginComputePass') {
              return desc => target.beginComputePass({ ...desc, timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
            }
            const v = Reflect.get(target, key, target);
            return typeof v === 'function' ? v.bind(target) : v;
          } });
          const pass = encoder.beginComputePass({ label: `${control.id}/${arm}/r${round}` });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, sceneGroupStatic);
          pass.setBindGroup(1, targets);
          pass.dispatchWorkgroups(Math.ceil(VIEW_W / 8), Math.ceil(VIEW_H / 8));
          pass.end();
          real.resolveQuerySet(query, 0, 2, resolve, 0);
          const timing = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          real.copyBufferToBuffer(resolve, 0, timing, 0, 16);
          const read = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
          real.copyTextureToBuffer({ texture: textures.get(5) }, { buffer: read, bytesPerRow: W * 8 }, [W, H]);
          device.queue.submit([real.finish()]);
          await timing.mapAsync(GPUMapMode.READ);
          const tbuf = Buffer.from(timing.getMappedRange().slice(0));
          timing.unmap();
          const ms = Number(tbuf.readBigUInt64LE(8) - tbuf.readBigUInt64LE(0)) / 1e6;
          assert.ok(Number.isFinite(ms) && ms >= 0);
          timings[arm].push(ms);
          await read.mapAsync(GPUMapMode.READ);
          const raw = Buffer.from(read.getMappedRange().slice(0));
          read.unmap();
          if (round === 0) {
            const key = `${control.id}:${arm}`;
            captures[key] = raw;
            await save(key + '.bin', raw);
            const stats = summarizeReadback(raw, control);
            await save(key + '-stats.json', JSON.stringify(stats));
          }
        }
      }
      let pairSingleDiff = 0, maxHalfDelta = 0;
      const ref = captures['resolved-on:pair'];
      const cand = captures['resolved-on:single'];
      assert.ok(ref && cand);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, on = x >= EYE_OFFSET && x < EYE_OFFSET + VIEW_W && y < VIEW_H && i % 2 === 0;
        if (!on) continue;
        for (let c = 0; c < 3; c++) {
          const a = decodeHalf(ref.readUInt16LE(i * 8 + c * 2)), b = decodeHalf(cand.readUInt16LE(i * 8 + c * 2));
          if (a !== b) pairSingleDiff++;
          maxHalfDelta = Math.max(maxHalfDelta, Math.abs(a - b));
        }
      }
      const off = captures['resolved-off:pair'], on = captures['resolved-on:pair'];
      let enabledChanged = 0;
      for (let i = 0; i < W * H * 8; i += 2) if (off[i] !== on[i] || off[i + 1] !== on[i + 1]) enabledChanged++;
      assert.ok(enabledChanged > 0, 'atmosphere enable control must change output');
      const median = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
      assert.equal(await device.popErrorScope(), null);
      scoped = false;
      assert.deepEqual(errors, []);
      result = {
        executionPassed: true, harnessRevision: HARNESS_REVISION, adapter: adapter.info.description,
        width: W, height: H, viewWidth: VIEW_W, viewHeight: VIEW_H, eyeOffset: EYE_OFFSET,
        preflight, compileMs, pairSingleDiff, maxHalfDelta, enabledChanged,
        timingMs: { pairMedian: median(timings.pair.slice(4)), singleMedian: median(timings.single.slice(4)),
          pairSamples: timings.pair.length, singleSamples: timings.single.length },
        controls: FRAME_CONTROLS.map(c => c.id), errors,
        ordinaryAccepted: false, performanceAccepted: false, visualAccepted: false,
      };
    } catch (e) { failure = e; }
    const cleanup = [];
    try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(String(e)); }
    if (scoped) try { const e = await device.popErrorScope(); if (e) cleanup.push(String(e.message)); } catch (e) { cleanup.push(String(e)); }
    for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(String(e)); }
    closing = true;
    device.destroy();
    await device.lost;
    device.removeEventListener('uncapturederror', onError);
    await save('errors.json', JSON.stringify({ errors, failure: failure ? String(failure.stack) : null, cleanup }, null, 2));
    if (failure || cleanup.length) throw new AggregateError([failure, ...cleanup].filter(Boolean), 'Rocket pair atmosphere AB failed');
    assert.deepEqual(errors, []);
    return result;
  });
  await save('report.json', JSON.stringify({ ...report, pins }, null, 2));
  return report;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({
    passed: r.executionPassed, harnessRevision: HARNESS_REVISION, pairSingleDiff: r.pairSingleDiff,
    maxHalfDelta: r.maxHalfDelta, timingMs: r.timingMs, compileMs: r.compileMs,
  }))).catch(e => { console.error(e); process.exitCode = 1; });
}

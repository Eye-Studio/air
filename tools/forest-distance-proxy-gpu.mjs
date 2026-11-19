/**
 * QA harness: canonical trees-only rigid draw vs distance-LOD candidate, plus
 * optional packed visible-range color+hit equivalence (not the LOD proxy).
 * Usage:
 *   node tools/forest-distance-proxy-gpu.mjs <absolute-output> [absolute-webgpu-index.js]
 *   node tools/forest-distance-proxy-gpu.mjs <absolute-output> <absolute-webgpu-index.js> --packed-visible
 * CPU assembly/stats always run. GPU A/B runs only when Dawn webgpu ESM loads.
 * Timestamps use beginRenderPass.timestampWrites (Dawn 0.62 rejects writeTimestamp).
 * Timing: warmed balanced ABBAAB interleaved series of batched clearDepth draws
 * spanning the timer quantum; zero bins retained; not FPS.
 * Quality: separate rigid color+hit snapshots at named poses with silhouette /
 * false-fill metrics (not SHA-only). Packed-visible mode asserts color+hit SHA
 * equality for full mesh vs same upload with drawRanges, counts draws/indexed
 * triangles, records warmed interleaved GPU batch timestamps plus host CPU
 * flat-oracle vs hierarchy selection med/p95 and encode med/p95 isolated from
 * fences. Hierarchy is baked once per units revision over authored AABBs.
 * No host defaults, deploy, or user-tab wiring. Not FPS.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { PNG } from 'pngjs';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import { createForestDistanceLodSelector } from '../engine/render/forest-distance-lod.mjs';
import {
  FOREST_DISTANCE_PROXY_REPR as REPR,
  assertForestDistanceProxyMeshContract,
  createForestDistanceProxyMeshBuilder,
} from '../engine/render/forest-distance-proxy-mesh.mjs';
import {
  buildForestVisibleHierarchy,
  buildForestVisibleUnits,
  createForestVisibilityScratch,
  forestVisibleRangesCover,
  selectForestVisibleRanges,
  selectForestVisibleRangesHierarchical,
} from '../engine/render/forest-visible-ranges.mjs';
import { createStaticWorldLayer } from '../engine/render/static-world-layer.mjs';
import { packRigidVertices } from '../rhi/rigid-surface-pass.mjs';
import { createRigidProPass } from '../rhi/rigid-pro-pass.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './helpers/half-float.mjs';

const W = 640, H = 360;
const TIMER_QUANTUM_NS = 65536;
const WARM_EACH = 4;
const ABBAAB = Object.freeze(['canonical', 'candidate', 'candidate', 'canonical', 'canonical', 'candidate']);
const SERIES_REPEATS = 8; // 8*6 = 48 measured slots => 24 samples/role
const BATCH_DRAWS = 16; // clearDepth each; timed first→last; spans quantum honestly
const sha = b => createHash('sha256').update(b).digest('hex');

function sourceRevision() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

const backgroundSource = `
struct Frame { size:vec4u, camera:vec4f, forward:vec4f, right:vec4f, up:vec4f, optics:vec4f, worldUp:vec4f };
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var colorOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(2) var hitOut:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var materialOut:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn backgroundMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=frame.size.xy)){return;}
 let uv=(vec2f(gid.xy)+.5-.5*vec2f(frame.size.xy))/f32(frame.size.y)*vec2f(1,-1);
 let rd=normalize(frame.forward.xyz+frame.optics.x*(uv.x*frame.right.xyz+uv.y*frame.up.xyz));
 var distance=-1.0;var normal=vec3f(0);var rgb=mix(vec3f(.13,.16,.18),vec3f(.10,.16,.25),clamp(rd.y,0.0,1.0));
 if(rd.y<-.000001){let t=-frame.camera.y/rd.y;if(t>0){distance=t;normal=frame.worldUp.xyz;rgb=vec3f(.035,.045,.025);}}
 var alpha=-1.0;if(distance>0){alpha=log2(1+distance);}
 textureStore(colorOut,gid.xy,vec4f(rgb,alpha));textureStore(hitOut,gid.xy,vec4f(normal,distance));
 textureStore(materialOut,gid.xy,vec4f(0,0,0,-1));
}`;

function fixedPoses(forest) {
  const nearest = forest.trees.reduce((a, b) => Math.hypot(a.east, a.north) < Math.hypot(b.east, b.north) ? a : b);
  return Object.freeze([
    Object.freeze({ name: 'spawn-wide', cameraLocal: [0, 2, 0], pitchDeg: 8 }),
    Object.freeze({ name: 'near-trunk', cameraLocal: [nearest.east, nearest.groundHeight + 2, -nearest.north - 1.4], pitchDeg: 5 }),
    Object.freeze({ name: 'mid-aisle', cameraLocal: [24, 3, -18], pitchDeg: 6 }),
  ]);
}

/** Packed-visible poses: ordinary three + optional dense-cells stress. */
function packedVisiblePoses(forest) {
  return Object.freeze([
    ...fixedPoses(forest),
    // Elevated lateral view across the 6m planting grid to fragment contiguous
    // index runs into many packed ranges (stress cost; not ordinary size).
    Object.freeze({ name: 'dense-cells', cameraLocal: [78, 18, -42], pitchDeg: -12 }),
  ]);
}

function summarizeHostMs(rawMs) {
  const sorted = [...rawMs].filter(Number.isFinite).sort((a, b) => a - b);
  return {
    count: sorted.length,
    rawMs: sorted,
    medianMs: median(sorted),
    p95Ms: percentileNearest(sorted, 95),
    maxMs: sorted.length ? sorted[sorted.length - 1] : null,
    minMs: sorted.length ? sorted[0] : null,
    note: 'Host performance.now() around select/encode only; excludes queue submit and fences. Not FPS.',
  };
}

function indexedTriangleCount(indexCount) {
  return indexCount / 3;
}

function rangeWorkStats(mesh, ranges) {
  const drawCount = ranges?.length ? ranges.length : 1;
  const indexCount = ranges?.length
    ? ranges.reduce((n, r) => n + r.indexCount, 0)
    : mesh.indices.length;
  return {
    drawCount,
    indexedTriangles: indexedTriangleCount(indexCount),
    indexCount,
  };
}

function median(sorted) {
  if (!sorted.length) return null;
  const m = (sorted.length - 1) / 2;
  const lo = sorted[Math.floor(m)], hi = sorted[Math.ceil(m)];
  return (lo + hi) / 2;
}

function percentileNearest(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function summarizeSamples(rawNs) {
  const sorted = [...rawNs].filter(Number.isFinite).sort((a, b) => a - b);
  const zeroCount = sorted.filter(v => v === 0).length;
  const bins = Object.create(null);
  for (const v of sorted) {
    const q = Math.round(v / TIMER_QUANTUM_NS);
    const key = String(q);
    bins[key] = (bins[key] ?? 0) + 1;
  }
  return {
    count: sorted.length,
    zeroCount,
    zeroBinRetained: true,
    rawNs: sorted,
    quantumNs: TIMER_QUANTUM_NS,
    quantumBins: bins, // key = multiples of quantum (incl "0")
    medianNs: median(sorted),
    p95Ns: percentileNearest(sorted, 95),
    maxNs: sorted.length ? sorted[sorted.length - 1] : null,
    minNs: sorted.length ? sorted[0] : null,
    note: 'GPU timestamp deltas are quantized; zeros are valid bins, not free work. Not FPS.',
  };
}

function silhouetteCompare(canonicalHit, candidateHit) {
  assert.equal(canonicalHit.length, candidateHit.length);
  assert.equal(canonicalHit.length, W * H * 16);
  let canonicalHits = 0, candidateHits = 0, both = 0, lost = 0, falseFill = 0;
  let nearerCandidate = 0, nearerCanonical = 0;
  for (let i = 0; i < W * H; i++) {
    const cd = canonicalHit.readFloatLE(i * 16 + 12);
    const ad = candidateHit.readFloatLE(i * 16 + 12);
    const c = cd > 0, a = ad > 0;
    if (c) canonicalHits++;
    if (a) candidateHits++;
    if (c && a) {
      both++;
      if (ad + 1e-3 < cd) nearerCandidate++;
      if (cd + 1e-3 < ad) nearerCanonical++;
    } else if (c && !a) lost++;
    else if (!c && a) falseFill++;
  }
  return {
    pixels: W * H,
    canonicalHits,
    candidateHits,
    preservedBoth: both,
    silhouetteLost: lost,
    groupHullFalseFill: falseFill,
    preservedOfCanonical: canonicalHits ? both / canonicalHits : null,
    falseFillOfCandidate: candidateHits ? falseFill / candidateHits : null,
    sharedNearerCandidate: nearerCandidate,
    sharedNearerCanonical: nearerCanonical,
    nonVacuous: canonicalHits > 0 && candidateHits > 0,
    note: 'falseFill = candidate hit where canonical miss (far AABB/group hull overdraw). lost = canonical hit missing in candidate. Not image acceptance.',
  };
}

async function buildCpuFixture(output) {
  const pins = {};
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value)
      : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' });
    pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const scope = { window: {} };
  for (const name of ['engine/world.js', 'engine/scene.js', 'engine/terrain/runtime-patch.js', 'engine/character/math.js']) {
    const source = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    vm.runInNewContext(source, scope, { filename: name });
  }
  const apis = scope.window;
  const { forest } = createForestScene({
    apis, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3, sceneSeed: 42,
  });
  const trees = forest.trees.map((t, id) => ({ ...t, id }));
  const builder = createForestDistanceProxyMeshBuilder({ mesh: forest.mesh, trees });
  const selector = createForestDistanceLodSelector({ trees });
  const poses = fixedPoses(forest);
  const poseReports = [];
  for (const pose of poses) {
    const selection = selector.select({
      viewId: pose.name,
      cameraLocal: pose.cameraLocal,
      fovYRadians: 80 * Math.PI / 180,
      renderHeight: H,
    });
    const assembled = builder.assemble(selection);
    assert.equal(assembled.representations.far, REPR.FAR_HULL);
    assertForestDistanceProxyMeshContract(assembled.combinedMesh, { packRigidVertices });
    poseReports.push({
      pose: pose.name,
      cameraLocal: pose.cameraLocal,
      counts: selection.counts,
      representations: assembled.representations,
      stats: assembled.stats,
      coverage: {
        coveredCount: assembled.coverage.coveredCount,
        totalTrees: assembled.coverage.totalTrees,
        near: assembled.coverage.nearIds.length,
        proxy: assembled.coverage.proxyIds.length,
        far: assembled.coverage.farIds.length,
      },
      ranges: assembled.ranges,
    });
  }
  const control = builder.canonicalTreeMesh();
  assertForestDistanceProxyMeshContract(control, { packRigidVertices });
  const revision = sourceRevision();
  const fixture = {
    width: W, height: H, sceneSeed: 42, revision,
    treeCount: trees.length,
    sourceTreeTriangles: builder.sourceTreeTriangles,
    controlTriangles: control.triangleCount,
    grassExcluded: true,
    representations: {
      near: REPR.NEAR_CANONICAL,
      middle: REPR.MIDDLE_COARSE,
      far: REPR.FAR_HULL,
      note: 'far-hull is a conservative AABB triangle box; not a voxel grid. Selector voxel/impostor labels remain classification-only.',
    },
    poses: poseReports,
    timingProtocol: {
      warmEach: WARM_EACH,
      pattern: ABBAAB,
      seriesRepeats: SERIES_REPEATS,
      batchDraws: BATCH_DRAWS,
      clearDepthPerDraw: true,
      quantumNs: TIMER_QUANTUM_NS,
      fpsClaimed: false,
    },
    scope: 'QA-only CPU drawable LOD meshes + optional Dawn rigid A/B. No host default, FPS, native, or MetalFX acceptance.',
  };
  await save('fixture.json', JSON.stringify(fixture, null, 2));
  await save('control-indices.bin', control.indices);
  await save('control-positions.bin', control.positions);
  const primary = builder.assemble(selector.select({
    viewId: poses[0].name,
    cameraLocal: poses[0].cameraLocal,
    fovYRadians: 80 * Math.PI / 180,
    renderHeight: H,
  }));
  await save('candidate-indices.bin', primary.combinedMesh.indices);
  await save('candidate-positions.bin', primary.combinedMesh.positions);
  return {
    pins, fixture, forest, apis, trees, builder, selector, control, primary, poses, revision,
  };
}

function poseBasis(forest, pose) {
  const pitch = pose.pitchDeg * Math.PI / 180;
  const cameraLocal = pose.cameraLocal;
  const localForward = [0, -Math.sin(pitch), Math.cos(pitch)];
  const localUp = [0, Math.cos(pitch), Math.sin(pitch)];
  const axes = forest.axes;
  const xyz = v => ({ x: v[0], y: v[1], z: v[2] });
  const world = v => axes[0].map((_, i) => axes.reduce((s, a, k) => s + a[i] * v[k], 0));
  const sunRaw = world([-0.35, 0.8, -0.45]);
  const sunLength = Math.hypot(...sunRaw);
  return {
    cameraLocal, localForward, localUp, axes, xyz, world,
    view: {
      renderOrigin: { ...forest.anchor },
      camPos: xyz(world(cameraLocal)),
      camRight: xyz(axes[0]),
      camUp: xyz(world(localUp)),
      camForward: xyz(world(localForward)),
      width: W, height: H, x: 0, y: 0, viewId: pose.name,
    },
    frame: {
      fov: 80, renderWidth: W, renderHeight: H, resetMotionBlur: true,
      enableSun: true, sunIntensity: 8, sunDir: xyz(sunRaw.map(v => v / sunLength)),
    },
  };
}

async function drawPair({ dawn, output, cpu }) {
  const { forest, apis, control, primary, poses, builder, selector, revision } = cpu;
  const api = await import(pathToFileURL(dawn).href);
  Object.assign(globalThis, api.globals);
  const atlasBytes = await readFile(new URL('../' + forest.textureURL, import.meta.url));
  const atlas = PNG.sync.read(atlasBytes);
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value)
      : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' });
  };

  return withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const timestamps = adapter.features.has('timestamp-query');
    if (!timestamps) {
      throw Error('timestamp-query unsupported on adapter; fail closed (no GPU timing evidence)');
    }
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
    const owned = [], errors = [];
    let rigid, closing = false, scoped = false;
    const own = r => (owned.push(r), r);
    const onError = e => errors.push(String(e.error.message));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    try {
      device.pushErrorScope('validation'); scoped = true;
      const texture = (label, format, usage) => own(device.createTexture({ label, size: [W, H], format, usage }));
      const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
        | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const color = texture('lod-hdr', 'rgba16float', usage);
      const hit = texture('lod-hit', 'rgba32float', usage);
      const material = texture('lod-material', 'rgba16float', usage);
      const emptySceneHit = texture('lod-empty-hit', 'rgba32float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const depth = texture('lod-depth', 'depth32float', GPUTextureUsage.RENDER_ATTACHMENT);
      const palette = own(device.createTexture({
        label: 'forest-palette', size: [atlas.width, atlas.height], format: 'rgba8unorm-srgb',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }));
      device.queue.writeTexture({ texture: palette }, atlas.data, { bytesPerRow: atlas.width * 4 }, [atlas.width, atlas.height]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const module = device.createShaderModule({ label: 'lod-background', code: backgroundSource });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'backgroundMain' } });
      const uniform = own(device.createBuffer({ size: 28 * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          ...([color, hit, material].map((t, i) => ({ binding: i + 1, resource: t.createView() }))),
        ],
      });
      rigid = await createRigidProPass(device, { frontFace: 'ccw', maxDraws: Math.max(64, BATCH_DRAWS + 4) });
      const layer = createStaticWorldLayer({
        mesh: control,
        anchor: ['x', 'y', 'z'].map(k => forest.anchor[k]),
        axes: forest.axes,
        makeViewProjection: (v, fov, aspect) => apis.EngineCharacterMath.mat4ViewProjRayMatch(new Float32Array(16), v.camRight, v.camUp, v.camForward, fov, aspect, 1),
      });

      const querySet = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const queryResolve = own(device.createBuffer({
        size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }));
      const queryRead = own(device.createBuffer({
        size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      }));

      const writeBg = (basis) => {
        const bg = new Float32Array(28);
        new Uint32Array(bg.buffer).set([W, H, 0, 0]);
        bg.set([...basis.cameraLocal, 0], 4);
        bg.set(basis.localForward, 8);
        bg.set([1, 0, 0], 12);
        bg.set(basis.localUp, 16);
        bg[20] = Math.tan(basis.frame.fov * Math.PI / 360);
        bg.set(basis.axes[1], 24);
        device.queue.writeBuffer(uniform, 0, bg);
      };

      /** Stamp begin on first rigid pass and end on last; middle passes untimed. */
      const wrapBatchTimestamps = (raw, passCount) => {
        const state = { index: 0, began: false, ended: false };
        const encoder = new Proxy(raw, {
          get(target, key) {
            if (key === 'beginRenderPass') {
              return (descriptor) => {
                const d = descriptor ?? {};
                if (d.label === 'rigid-pro-surface') {
                  const i = state.index++;
                  const writes = {};
                  if (i === 0) {
                    writes.querySet = querySet;
                    writes.beginningOfPassWriteIndex = 0;
                    state.began = true;
                    if (passCount === 1) {
                      writes.endOfPassWriteIndex = 1;
                      state.ended = true;
                    }
                  } else if (i === passCount - 1) {
                    writes.querySet = querySet;
                    writes.endOfPassWriteIndex = 1;
                    state.ended = true;
                  }
                  if (writes.querySet) return target.beginRenderPass({ ...d, timestampWrites: writes });
                }
                return target.beginRenderPass(d);
              };
            }
            const value = Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return { encoder, state };
      };

      const encodeBackground = (encoder) => {
        const p = encoder.beginComputePass();
        p.setPipeline(pipeline); p.setBindGroup(0, group);
        p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); p.end();
      };

      const encodeRigidBatch = (encoder, handle, drawPacket, batchDraws) => {
        rigid.beginFrame();
        for (let i = 0; i < batchDraws; i++) {
          rigid.encode(encoder, handle, {
            frame: drawPacket,
            viewport: { x: 0, y: 0, width: W, height: H },
            colorView: color.createView(), hitView: hit.createView(), materialView: material.createView(),
            sceneHitView: emptySceneHit.createView(), depthView: depth.createView(),
            // Independent clears: repeat draws must not depth-reject each other.
            clearDepth: true,
          });
        }
      };

      /** Timing-only: no image readback. Batched clearDepth draws; retain zero deltas. */
      const measureBatch = async (label, handle, drawPacket, { batchDraws = BATCH_DRAWS } = {}) => {
        const raw = device.createCommandEncoder({ label });
        const { encoder, state } = wrapBatchTimestamps(raw, batchDraws);
        encodeBackground(encoder);
        encodeRigidBatch(encoder, handle, drawPacket, batchDraws);
        assert.ok(state.began && state.ended, 'batch timestamp begin/end not stamped');
        assert.equal(state.index, batchDraws);
        raw.resolveQuerySet(querySet, 0, 2, queryResolve, 0);
        raw.copyBufferToBuffer(queryResolve, 0, queryRead, 0, 16);
        device.queue.submit([raw.finish()]);
        await device.queue.onSubmittedWorkDone();
        await queryRead.mapAsync(GPUMapMode.READ);
        const t = Buffer.from(queryRead.getMappedRange().slice(0));
        queryRead.unmap();
        await save(`${label}-timestamps.bin`, t);
        const begin = t.readBigUInt64LE(0);
        const end = t.readBigUInt64LE(8);
        assert.ok(end >= begin, `${label} timestamp end < begin`);
        // Do NOT assert delta > 0: independent samples may quantize to zero.
        return Number(end - begin);
      };

      /** Quality snapshot: single clearDepth draw + color/hit readback. */
      const snapshotOnce = async (label, handle, drawPacket) => {
        const raw = device.createCommandEncoder({ label });
        encodeBackground(raw);
        rigid.beginFrame();
        rigid.encode(raw, handle, {
          frame: drawPacket,
          viewport: { x: 0, y: 0, width: W, height: H },
          colorView: color.createView(), hitView: hit.createView(), materialView: material.createView(),
          sceneHitView: emptySceneHit.createView(), depthView: depth.createView(), clearDepth: true,
        });
        const colorRead = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        const hitRead = own(device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        raw.copyTextureToBuffer({ texture: color }, { buffer: colorRead, bytesPerRow: W * 8 }, [W, H]);
        raw.copyTextureToBuffer({ texture: hit }, { buffer: hitRead, bytesPerRow: W * 16 }, [W, H]);
        device.queue.submit([raw.finish()]);
        await device.queue.onSubmittedWorkDone();
        await colorRead.mapAsync(GPUMapMode.READ);
        await hitRead.mapAsync(GPUMapMode.READ);
        const colorBytes = Buffer.from(new Uint8Array(colorRead.getMappedRange()));
        const hitBytes = Buffer.from(new Uint8Array(hitRead.getMappedRange()));
        colorRead.unmap(); hitRead.unmap();
        const png = new PNG({ width: W, height: H });
        for (let i = 0; i < W * H; i++) {
          for (let c = 0; c < 3; c++) {
            const v = Math.max(0, decodeHalf(colorBytes.readUInt16LE(i * 8 + c * 2)));
            png.data[i * 4 + c] = Math.round(255 * Math.min(1, Math.pow(v / (v + 1), 0.4545)));
          }
          png.data[i * 4 + 3] = 255;
        }
        await save(`${label}.png`, PNG.sync.write(png));
        await save(`${label}-color.bin`, colorBytes);
        await save(`${label}-hit.bin`, hitBytes);
        return { colorSha: sha(colorBytes), hitSha: sha(hitBytes), hitBytes, colorBytes };
      };

      // --- Timing series at spawn-wide (pose0), interleaved warmed ABBAAB ---
      const timingPose = poses[0];
      const timingBasis = poseBasis(forest, timingPose);
      writeBg(timingBasis);
      const timingTicket = layer.captureFrame();
      const [timingDraw] = timingTicket.createForView(timingBasis.view, timingBasis.frame);
      const controlHandle = rigid.upload(control, palette.createView(), sampler);
      const timingCandidateHandle = rigid.upload(primary.combinedMesh, palette.createView(), sampler);
      const handles = { canonical: controlHandle, candidate: timingCandidateHandle };

      for (let w = 0; w < WARM_EACH; w++) {
        for (const role of ['canonical', 'candidate']) {
          await measureBatch(`warm-${role}-${w}`, handles[role], timingDraw.frame, { batchDraws: BATCH_DRAWS });
        }
      }

      const measuredOrder = [];
      for (let r = 0; r < SERIES_REPEATS; r++) {
        for (const role of ABBAAB) measuredOrder.push(role);
      }
      const rawByRole = { canonical: [], candidate: [] };
      let sampleIdx = 0;
      for (const role of measuredOrder) {
        const ns = await measureBatch(`meas-${role}-${sampleIdx}`, handles[role], timingDraw.frame, { batchDraws: BATCH_DRAWS });
        rawByRole[role].push(ns);
        sampleIdx++;
      }
      timingTicket.commit();

      const timing = {
        pose: timingPose.name,
        unit: 'ns',
        timestampQuery: true,
        method: 'beginRenderPass.timestampWrites begin@first/end@last of clearDepth batch; resolve offset 0 / 256B; serialized MAP_READ',
        quantumNs: TIMER_QUANTUM_NS,
        batchDraws: BATCH_DRAWS,
        clearDepthPerDraw: true,
        depthRejectedRepeats: false,
        warmEach: WARM_EACH,
        balancedOrder: ABBAAB,
        seriesRepeats: SERIES_REPEATS,
        measuredOrder,
        canonical: summarizeSamples(rawByRole.canonical),
        candidate: summarizeSamples(rawByRole.candidate),
        fpsClaimed: false,
        note: 'Batched clearDepth draws span timer quantum; raw samples retain zero bins. Not presentation FPS.',
      };
      await save('timing-series.json', JSON.stringify(timing, null, 2));

      // --- Separate quality snapshots at named poses ---
      const poseQuality = [];
      for (const pose of poses) {
        const basis = poseBasis(forest, pose);
        writeBg(basis);
        const ticket = layer.captureFrame();
        const [draw] = ticket.createForView(basis.view, basis.frame);
        const selection = selector.select({
          viewId: pose.name,
          cameraLocal: pose.cameraLocal,
          fovYRadians: 80 * Math.PI / 180,
          renderHeight: H,
        });
        const assembled = builder.assemble(selection);
        assert.equal(assembled.representations.far, REPR.FAR_HULL);
        const candHandle = rigid.upload(assembled.combinedMesh, palette.createView(), sampler);
        const canon = await snapshotOnce(`${pose.name}-canonical`, controlHandle, draw.frame);
        const cand = await snapshotOnce(`${pose.name}-candidate`, candHandle, draw.frame);
        const silhouette = silhouetteCompare(canon.hitBytes, cand.hitBytes);
        assert.ok(silhouette.nonVacuous, `${pose.name} vacuous silhouette`);
        ticket.commit();
        poseQuality.push({
          pose: pose.name,
          triangles: {
            canonical: control.triangleCount,
            candidate: assembled.stats.candidateTriangles,
            near: assembled.stats.nearTriangles,
            middle: assembled.stats.middleTriangles,
            farHull: assembled.stats.farTriangles,
          },
          representations: assembled.representations,
          images: {
            canonical: { colorSha: canon.colorSha, hitSha: canon.hitSha, hits: silhouette.canonicalHits },
            candidate: { colorSha: cand.colorSha, hitSha: cand.hitSha, hits: silhouette.candidateHits },
            colorShaEqual: canon.colorSha === cand.colorSha,
            hitShaEqual: canon.hitSha === cand.hitSha,
          },
          silhouette,
        });
      }

      const validation = await device.popErrorScope(); scoped = false;
      assert.equal(validation, null, validation?.message);
      assert.deepEqual(errors, []);
      layer.dispose();
      selector.dispose();

      const report = {
        runtimeVerified: true,
        revision,
        adapter: adapter.info.description,
        triangles: {
          canonical: control.triangleCount,
          candidate: primary.stats.candidateTriangles,
          near: primary.stats.nearTriangles,
          middle: primary.stats.middleTriangles,
          farHull: primary.stats.farTriangles,
        },
        timing,
        poseQuality,
        qualityAccepted: false,
        performanceAccepted: false,
        ordinaryAccepted: false,
        nativeAccepted: false,
        metalFxClaimed: false,
        fpsClaimed: false,
      };
      await save('gpu-report.json', JSON.stringify(report, null, 2));
      return report;
    } finally {
      try { selector?.dispose?.(); } catch { /* cleanup */ }
      if (scoped) try { await device.popErrorScope(); } catch { /* cleanup */ }
      try { await device.queue.onSubmittedWorkDone(); } catch { /* cleanup fence */ }
      try { rigid?.dispose(); } catch { /* cleanup */ }
      for (const r of owned) try { r.destroy(); } catch { /* cleanup */ }
      closing = true;
      device.removeEventListener('uncapturederror', onError);
      device.destroy();
    }
  });
}

/** Trees-only mesh for packed-visible A/B (same vertices/indices as control). */
function treesOnlyMesh(forest) {
  const trees = forest.trees;
  const end = trees.reduce((n, t) => Math.max(n, t.indexStart + t.indexCount), 0);
  return {
    name: 'forest-trees',
    positions: forest.mesh.positions,
    normals: forest.mesh.normals,
    uvs: forest.mesh.uvs,
    indices: forest.mesh.indices.subarray(0, end),
    bounds: forest.mesh.bounds,
    frontFace: forest.mesh.frontFace,
  };
}

function compactMeshByRanges(mesh, ranges) {
  if (!ranges.length) {
    return {
      ...mesh,
      indices: new Uint32Array(0),
    };
  }
  const total = ranges.reduce((n, r) => n + r.indexCount, 0);
  const indices = new Uint32Array(total);
  let at = 0;
  for (const range of ranges) {
    indices.set(mesh.indices.subarray(range.firstIndex, range.firstIndex + range.indexCount), at);
    at += range.indexCount;
  }
  return {
    name: 'forest-trees-compact',
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices,
    bounds: mesh.bounds,
    frontFace: mesh.frontFace,
  };
}

async function drawPackedVisible({ dawn, output, forest, apis, poses, revision }) {
  const api = await import(pathToFileURL(dawn).href);
  Object.assign(globalThis, api.globals);
  const atlasBytes = await readFile(new URL('../' + forest.textureURL, import.meta.url));
  const atlas = PNG.sync.read(atlasBytes);
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value)
      : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' });
  };
  const mesh = treesOnlyMesh(forest);
  const trees = forest.trees.map((t, id) => ({ ...t, id }));
  const units = buildForestVisibleUnits({ mesh, trees, boundsMode: 'authored' });
  const hierarchy = buildForestVisibleHierarchy(units);
  const scratch = createForestVisibilityScratch(hierarchy);
  const fullWork = rangeWorkStats(mesh, null);

  return withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const timestamps = adapter.features.has('timestamp-query');
    if (!timestamps) {
      throw Error('timestamp-query unsupported on adapter; fail closed (no GPU timing evidence)');
    }
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
    const owned = [], errors = [];
    let rigid, closing = false, scoped = false;
    const own = r => (owned.push(r), r);
    const onError = e => errors.push(String(e.error.message));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    try {
      device.pushErrorScope('validation'); scoped = true;
      const texture = (label, format, usage) => own(device.createTexture({ label, size: [W, H], format, usage }));
      const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
        | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const color = texture('vis-hdr', 'rgba16float', usage);
      const hit = texture('vis-hit', 'rgba32float', usage);
      const material = texture('vis-material', 'rgba16float', usage);
      const emptySceneHit = texture('vis-empty-hit', 'rgba32float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const depth = texture('vis-depth', 'depth32float', GPUTextureUsage.RENDER_ATTACHMENT);
      const palette = own(device.createTexture({
        label: 'forest-palette', size: [atlas.width, atlas.height], format: 'rgba8unorm-srgb',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }));
      device.queue.writeTexture({ texture: palette }, atlas.data, { bytesPerRow: atlas.width * 4 }, [atlas.width, atlas.height]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const module = device.createShaderModule({ label: 'vis-background', code: backgroundSource });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'backgroundMain' } });
      const uniform = own(device.createBuffer({ size: 28 * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          ...([color, hit, material].map((t, i) => ({ binding: i + 1, resource: t.createView() }))),
        ],
      });
      rigid = await createRigidProPass(device, { frontFace: 'ccw', maxDraws: Math.max(64, BATCH_DRAWS + 4) });
      const layer = createStaticWorldLayer({
        mesh,
        anchor: ['x', 'y', 'z'].map(k => forest.anchor[k]),
        axes: forest.axes,
        makeViewProjection: (v, fov, aspect) => apis.EngineCharacterMath.mat4ViewProjRayMatch(new Float32Array(16), v.camRight, v.camUp, v.camForward, fov, aspect, 1),
      });
      const handle = rigid.upload(mesh, palette.createView(), sampler);
      const paletteView = palette.createView();

      const querySet = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const queryResolve = own(device.createBuffer({
        size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }));
      const queryRead = own(device.createBuffer({
        size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      }));

      const writeBg = (basis) => {
        const bg = new Float32Array(28);
        new Uint32Array(bg.buffer).set([W, H, 0, 0]);
        bg.set([...basis.cameraLocal, 0], 4);
        bg.set(basis.localForward, 8);
        bg.set([1, 0, 0], 12);
        bg.set(basis.localUp, 16);
        bg[20] = Math.tan(basis.frame.fov * Math.PI / 360);
        bg.set(basis.axes[1], 24);
        device.queue.writeBuffer(uniform, 0, bg);
      };

      const wrapBatchTimestamps = (raw, passCount) => {
        const state = { index: 0, began: false, ended: false };
        const encoder = new Proxy(raw, {
          get(target, key) {
            if (key === 'beginRenderPass') {
              return (descriptor) => {
                const d = descriptor ?? {};
                if (d.label === 'rigid-pro-surface') {
                  const i = state.index++;
                  const writes = {};
                  if (i === 0) {
                    writes.querySet = querySet;
                    writes.beginningOfPassWriteIndex = 0;
                    state.began = true;
                    if (passCount === 1) {
                      writes.endOfPassWriteIndex = 1;
                      state.ended = true;
                    }
                  } else if (i === passCount - 1) {
                    writes.querySet = querySet;
                    writes.endOfPassWriteIndex = 1;
                    state.ended = true;
                  }
                  if (writes.querySet) return target.beginRenderPass({ ...d, timestampWrites: writes });
                }
                return target.beginRenderPass(d);
              };
            }
            const value = Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return { encoder, state };
      };

      const encodeBackground = (encoder) => {
        const p = encoder.beginComputePass();
        p.setPipeline(pipeline); p.setBindGroup(0, group);
        p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); p.end();
      };

      const encodeRigidBatch = (encoder, meshHandle, drawPacket, batchDraws, drawRanges) => {
        rigid.beginFrame();
        for (let i = 0; i < batchDraws; i++) {
          const args = {
            frame: drawPacket,
            viewport: { x: 0, y: 0, width: W, height: H },
            colorView: color.createView(), hitView: hit.createView(), materialView: material.createView(),
            sceneHitView: emptySceneHit.createView(), depthView: depth.createView(),
            clearDepth: true,
          };
          if (drawRanges) args.drawRanges = drawRanges;
          rigid.encode(encoder, meshHandle, args);
        }
      };

      const measureBatch = async (label, meshHandle, drawPacket, drawRanges, { batchDraws = BATCH_DRAWS } = {}) => {
        const raw = device.createCommandEncoder({ label });
        const { encoder, state } = wrapBatchTimestamps(raw, batchDraws);
        encodeBackground(encoder);
        encodeRigidBatch(encoder, meshHandle, drawPacket, batchDraws, drawRanges);
        assert.ok(state.began && state.ended, 'batch timestamp begin/end not stamped');
        assert.equal(state.index, batchDraws);
        raw.resolveQuerySet(querySet, 0, 2, queryResolve, 0);
        raw.copyBufferToBuffer(queryResolve, 0, queryRead, 0, 16);
        device.queue.submit([raw.finish()]);
        await device.queue.onSubmittedWorkDone();
        await queryRead.mapAsync(GPUMapMode.READ);
        const t = Buffer.from(queryRead.getMappedRange().slice(0));
        queryRead.unmap();
        await save(`${label}-timestamps.bin`, t);
        const begin = t.readBigUInt64LE(0);
        const end = t.readBigUInt64LE(8);
        assert.ok(end >= begin, `${label} timestamp end < begin`);
        return Number(end - begin);
      };

      const snapshot = async (label, meshHandle, drawRanges) => {
        const raw = device.createCommandEncoder({ label });
        encodeBackground(raw);
        rigid.beginFrame();
        const args = {
          frame: drawPacket,
          viewport: { x: 0, y: 0, width: W, height: H },
          colorView: color.createView(), hitView: hit.createView(), materialView: material.createView(),
          sceneHitView: emptySceneHit.createView(), depthView: depth.createView(), clearDepth: true,
        };
        if (drawRanges) args.drawRanges = drawRanges;
        rigid.encode(raw, meshHandle, args);
        const colorRead = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        const hitRead = own(device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        raw.copyTextureToBuffer({ texture: color }, { buffer: colorRead, bytesPerRow: W * 8 }, [W, H]);
        raw.copyTextureToBuffer({ texture: hit }, { buffer: hitRead, bytesPerRow: W * 16 }, [W, H]);
        device.queue.submit([raw.finish()]);
        await device.queue.onSubmittedWorkDone();
        await colorRead.mapAsync(GPUMapMode.READ);
        await hitRead.mapAsync(GPUMapMode.READ);
        const colorBytes = Buffer.from(new Uint8Array(colorRead.getMappedRange()));
        const hitBytes = Buffer.from(new Uint8Array(hitRead.getMappedRange()));
        colorRead.unmap(); hitRead.unmap();
        await save(`${label}-color.bin`, colorBytes);
        await save(`${label}-hit.bin`, hitBytes);
        return { colorSha: sha(colorBytes), hitSha: sha(hitBytes) };
      };

      /** Host-only encode wall: builds encoder, never submits / fences. */
      const hostEncodeOnce = (meshHandle, drawPacket, drawRanges) => {
        const raw = device.createCommandEncoder({ label: 'host-encode-discard' });
        rigid.beginFrame();
        const args = {
          frame: drawPacket,
          viewport: { x: 0, y: 0, width: W, height: H },
          colorView: color.createView(), hitView: hit.createView(), materialView: material.createView(),
          sceneHitView: emptySceneHit.createView(), depthView: depth.createView(), clearDepth: true,
        };
        if (drawRanges) args.drawRanges = drawRanges;
        const t0 = performance.now();
        rigid.encode(raw, meshHandle, args);
        const ms = performance.now() - t0;
        raw.finish(); // discard without submit
        return ms;
      };

      let drawPacket;
      const poseReports = [];
      // Plumbing witness: same upload, full draw vs one full-span drawRanges.
      {
        const basis = poseBasis(forest, poses[0]);
        writeBg(basis);
        const ticket = layer.captureFrame();
        const [draw] = ticket.createForView(basis.view, basis.frame);
        drawPacket = draw.frame;
        const full = await snapshot('plumbing-full', handle, null);
        const spanned = await snapshot('plumbing-span', handle, [{ firstIndex: 0, indexCount: mesh.indices.length }]);
        ticket.commit();
        assert.equal(full.colorSha, spanned.colorSha, 'full-span drawRanges color mismatch');
        assert.equal(full.hitSha, spanned.hitSha, 'full-span drawRanges hit mismatch');
        poseReports.push({
          pose: 'plumbing-full-span',
          colorShaEqual: true,
          hitShaEqual: true,
          fullEqualRanges: true,
          full, spanned,
          work: { full: fullWork, ranges: fullWork },
        });
      }

      for (const pose of poses) {
        const basis = poseBasis(forest, pose);
        writeBg(basis);
        const ticket = layer.captureFrame();
        const [draw] = ticket.createForView(basis.view, basis.frame);
        drawPacket = draw.frame;
        const vp = draw.frame.subarray(0, 16);
        const model = draw.frame.subarray(16, 32);
        const flat = selectForestVisibleRanges(units, vp, model);
        const selection = selectForestVisibleRangesHierarchical(hierarchy, vp, model, { scratch });
        assert.ok(forestVisibleRangesCover(flat, selection), `${pose.name} hierarchy dropped flat visibles`);
        assert.deepEqual(selection.ranges, flat.ranges, `${pose.name} hierarchy ranges != flat oracle`);
        const rangesWork = rangeWorkStats(mesh, selection.ranges);
        let fullSnap = null, ranged = null, compact = null;
        let colorEqual = false, hitEqual = false, fullEqualRanges = false;
        if (selection.ranges.length) {
          fullSnap = await snapshot(`${pose.name}-full`, handle, null);
          ranged = await snapshot(`${pose.name}-ranges`, handle, selection.ranges);
          fullEqualRanges = fullSnap.colorSha === ranged.colorSha && fullSnap.hitSha === ranged.hitSha;
          assert.ok(fullEqualRanges, `${pose.name} full vs ranges color/hit mismatch`);
          const compactMesh = compactMeshByRanges(mesh, selection.ranges);
          const compactHandle = rigid.upload(compactMesh, paletteView, sampler);
          compact = await snapshot(`${pose.name}-compact`, compactHandle, null);
          colorEqual = ranged.colorSha === compact.colorSha;
          hitEqual = ranged.hitSha === compact.hitSha;
          assert.ok(colorEqual && hitEqual, `${pose.name} ranges vs compacted selected mesh mismatch`);
        } else {
          fullSnap = await snapshot(`${pose.name}-full`, handle, null);
          ranged = { colorSha: null, hitSha: null, note: 'drawRanges=[] skips rigid draw' };
          compact = { colorSha: null, hitSha: null, note: 'empty selection' };
          colorEqual = true;
          hitEqual = true;
          fullEqualRanges = false;
          assert.equal(selection.selectedUnitCount, 0);
        }
        ticket.commit();
        poseReports.push({
          pose: pose.name,
          selectedUnitCount: selection.selectedUnitCount,
          packedRangeCount: selection.packedRangeCount,
          fallback: selection.fallback,
          rangeCount: selection.ranges.length,
          flatEqualHierarchy: true,
          hierarchyStats: selection.hierarchyStats,
          work: { full: fullWork, ranges: rangesWork },
          fullEqualRanges,
          colorShaEqual: colorEqual,
          hitShaEqual: hitEqual,
          full: fullSnap,
          ranged,
          compact,
        });
      }

      // --- Ordinary-size (spawn-wide) host CPU + interleaved GPU batch costs ---
      const timingPose = poses.find(p => p.name === 'spawn-wide') ?? poses[0];
      const timingBasis = poseBasis(forest, timingPose);
      writeBg(timingBasis);
      const timingTicket = layer.captureFrame();
      const [timingDraw] = timingTicket.createForView(timingBasis.view, timingBasis.frame);
      drawPacket = timingDraw.frame;
      const timingVp = timingDraw.frame.subarray(0, 16);
      const timingModel = timingDraw.frame.subarray(16, 32);
      const timingFlat = selectForestVisibleRanges(units, timingVp, timingModel);
      const timingSelection = selectForestVisibleRangesHierarchical(
        hierarchy, timingVp, timingModel, { scratch },
      );
      assert.deepEqual(timingSelection.ranges, timingFlat.ranges, 'spawn-wide hierarchy != flat');
      assert.ok(timingSelection.ranges.length, 'ordinary spawn-wide must retain visible ranges');
      const ordinaryWork = {
        full: fullWork,
        ranges: rangeWorkStats(mesh, timingSelection.ranges),
        selectedUnitCount: timingSelection.selectedUnitCount,
        packedRangeCount: timingSelection.packedRangeCount,
        fallback: timingSelection.fallback,
        hierarchyStats: timingSelection.hierarchyStats,
      };

      const HOST_WARM = 8;
      const HOST_SAMPLES = 48;
      for (let i = 0; i < HOST_WARM; i++) {
        selectForestVisibleRanges(units, timingVp, timingModel);
        selectForestVisibleRangesHierarchical(hierarchy, timingVp, timingModel, { scratch });
        hostEncodeOnce(handle, timingDraw.frame, null);
        hostEncodeOnce(handle, timingDraw.frame, timingSelection.ranges);
      }
      const selectionFlatMs = [];
      const selectionHierarchyMs = [];
      const encodeFullMs = [];
      const encodeRangesMs = [];
      for (let i = 0; i < HOST_SAMPLES; i++) {
        const f0 = performance.now();
        selectForestVisibleRanges(units, timingVp, timingModel);
        selectionFlatMs.push(performance.now() - f0);
        const h0 = performance.now();
        const sel = selectForestVisibleRangesHierarchical(
          hierarchy, timingVp, timingModel, { scratch },
        );
        selectionHierarchyMs.push(performance.now() - h0);
        encodeFullMs.push(hostEncodeOnce(handle, timingDraw.frame, null));
        encodeRangesMs.push(hostEncodeOnce(handle, timingDraw.frame, sel.ranges));
      }
      const hostCpu = {
        pose: timingPose.name,
        warmEach: HOST_WARM,
        samples: HOST_SAMPLES,
        isolatedFromFences: true,
        hierarchyBake: hierarchy.bake,
        selectionFlat: summarizeHostMs(selectionFlatMs),
        selectionHierarchy: summarizeHostMs(selectionHierarchyMs),
        // Back-compat alias: primary candidate select path is hierarchy.
        selection: summarizeHostMs(selectionHierarchyMs),
        encodeFull: summarizeHostMs(encodeFullMs),
        encodeRanges: summarizeHostMs(encodeRangesMs),
        targetMedianMs: 0.3,
        note: 'Host flat-oracle vs hierarchy select + encode only; encoders finished without queue submit/fence. Hierarchy bake is once/revision. Not FPS.',
      };

      for (let w = 0; w < WARM_EACH; w++) {
        await measureBatch(`warm-full-${w}`, handle, timingDraw.frame, null);
        await measureBatch(`warm-ranges-${w}`, handle, timingDraw.frame, timingSelection.ranges);
      }
      const measuredOrder = [];
      for (let r = 0; r < SERIES_REPEATS; r++) {
        for (const role of ABBAAB) measuredOrder.push(role === 'canonical' ? 'full' : 'ranges');
      }
      const rawByRole = { full: [], ranges: [] };
      let sampleIdx = 0;
      for (const role of measuredOrder) {
        const ranges = role === 'ranges' ? timingSelection.ranges : null;
        const ns = await measureBatch(`meas-${role}-${sampleIdx}`, handle, timingDraw.frame, ranges);
        rawByRole[role].push(ns);
        sampleIdx++;
      }
      timingTicket.commit();

      const timing = {
        pose: timingPose.name,
        unit: 'ns',
        timestampQuery: true,
        method: 'beginRenderPass.timestampWrites begin@first/end@last of clearDepth batch; resolve offset 0 / 256B; serialized MAP_READ',
        quantumNs: TIMER_QUANTUM_NS,
        batchDraws: BATCH_DRAWS,
        clearDepthPerDraw: true,
        depthRejectedRepeats: false,
        warmEach: WARM_EACH,
        balancedOrder: ['full', 'ranges', 'ranges', 'full', 'full', 'ranges'],
        seriesRepeats: SERIES_REPEATS,
        measuredOrder,
        work: ordinaryWork,
        full: summarizeSamples(rawByRole.full),
        ranges: summarizeSamples(rawByRole.ranges),
        fpsClaimed: false,
        note: 'Batched clearDepth draws span timer quantum; raw samples retain zero bins. Full vs packed ranges at ordinary spawn-wide. Not presentation FPS.',
      };
      await save('timing-series.json', JSON.stringify({ timing, hostCpu }, null, 2));

      const densePose = poses.find(p => p.name === 'dense-cells');
      let denseStress = null;
      if (densePose) {
        const denseReport = poseReports.find(p => p.pose === 'dense-cells');
        const denseBasis = poseBasis(forest, densePose);
        const denseTicket = layer.captureFrame();
        const [denseDraw] = denseTicket.createForView(denseBasis.view, denseBasis.frame);
        const denseVp = denseDraw.frame.subarray(0, 16);
        const denseModel = denseDraw.frame.subarray(16, 32);
        for (let i = 0; i < HOST_WARM; i++) {
          selectForestVisibleRanges(units, denseVp, denseModel);
          selectForestVisibleRangesHierarchical(hierarchy, denseVp, denseModel, { scratch });
        }
        const denseFlatMs = [];
        const denseHierMs = [];
        for (let i = 0; i < HOST_SAMPLES; i++) {
          const f0 = performance.now();
          selectForestVisibleRanges(units, denseVp, denseModel);
          denseFlatMs.push(performance.now() - f0);
          const h0 = performance.now();
          selectForestVisibleRangesHierarchical(hierarchy, denseVp, denseModel, { scratch });
          denseHierMs.push(performance.now() - h0);
        }
        denseTicket.commit();
        denseStress = {
          pose: densePose.name,
          selectedUnitCount: denseReport?.selectedUnitCount ?? null,
          packedRangeCount: denseReport?.packedRangeCount ?? null,
          fallback: denseReport?.fallback ?? null,
          hierarchyStats: denseReport?.hierarchyStats ?? null,
          work: denseReport?.work ?? null,
          fullEqualRanges: denseReport?.fullEqualRanges ?? null,
          hostCpu: {
            selectionFlat: summarizeHostMs(denseFlatMs),
            selectionHierarchy: summarizeHostMs(denseHierMs),
            samples: HOST_SAMPLES,
            warmEach: HOST_WARM,
          },
          note: 'Dense-cells stress: work/image counts + warmed host flat vs hierarchy CPU; no separate GPU timer series.',
        };
      }

      // Distinct synthetic dense-grid CPU stress (authored AABBs; not forest mesh proxy).
      const gridUnits = (() => {
        const nx = 32, nz = 32, spacing = 2;
        const positions = [];
        const indices = [];
        const gridTrees = [];
        let vert = 0;
        for (let iz = 0; iz < nz; iz++) {
          for (let ix = 0; ix < nx; ix++) {
            const east = (ix - (nx - 1) / 2) * spacing;
            const north = (iz - (nz - 1) / 2) * spacing;
            const z = -north;
            const base = vert;
            positions.push(east - 0.15, 0, z, east + 0.15, 0, z, east, 1, z);
            indices.push(base, base + 1, base + 2);
            gridTrees.push({
              id: gridTrees.length, east, north, height: 1, radius: 0.2, groundHeight: 0,
              indexStart: gridTrees.length * 3, indexCount: 3,
            });
            vert += 3;
          }
        }
        return buildForestVisibleUnits({
          mesh: { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
          trees: gridTrees,
          boundsMode: 'authored',
        });
      })();
      const gridHierarchy = buildForestVisibleHierarchy(gridUnits);
      const gridScratch = createForestVisibilityScratch(gridHierarchy);
      const gridVp = new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
      ]);
      const gridModel = new Float32Array(gridVp);
      for (let i = 0; i < HOST_WARM; i++) {
        selectForestVisibleRanges(gridUnits, gridVp, gridModel);
        selectForestVisibleRangesHierarchical(gridHierarchy, gridVp, gridModel, { scratch: gridScratch });
      }
      const gridFlatMs = [];
      const gridHierMs = [];
      let gridVisited = null;
      let gridTested = null;
      for (let i = 0; i < HOST_SAMPLES; i++) {
        const f0 = performance.now();
        selectForestVisibleRanges(gridUnits, gridVp, gridModel);
        gridFlatMs.push(performance.now() - f0);
        const h0 = performance.now();
        const gSel = selectForestVisibleRangesHierarchical(
          gridHierarchy, gridVp, gridModel, { scratch: gridScratch },
        );
        gridHierMs.push(performance.now() - h0);
        gridVisited = gSel.hierarchyStats.visitedNodes;
        gridTested = gSel.hierarchyStats.testedUnits;
      }
      const denseGridCpuStress = {
        unitCount: gridUnits.length,
        hierarchyBake: gridHierarchy.bake,
        visitedNodes: gridVisited,
        testedUnits: gridTested,
        selectionFlat: summarizeHostMs(gridFlatMs),
        selectionHierarchy: summarizeHostMs(gridHierMs),
        note: 'Synthetic 32x32 authored-AABB grid; CPU-only flat vs hierarchy. Distinct from 1088-tree forest fixture.',
      };

      const validation = await device.popErrorScope(); scoped = false;
      assert.equal(validation, null, validation?.message);
      assert.deepEqual(errors, []);
      layer.dispose();
      const report = {
        mode: 'packed-visible-ranges-hierarchy',
        runtimeVerified: true,
        revision,
        adapter: adapter.info.description,
        unitCount: units.length,
        hierarchyBake: hierarchy.bake,
        fullMesh: fullWork,
        ordinaryWork,
        hostCpu,
        timing,
        denseStress,
        denseGridCpuStress,
        poseReports,
        qualityAccepted: false,
        performanceAccepted: false,
        ordinaryAccepted: false,
        nativeAccepted: false,
        metalFxClaimed: false,
        fpsClaimed: false,
        note: 'Hierarchy select over authored unit AABBs; flat oracle retained. Exact color+hit equality full vs drawRanges. Warmed GPU batch timestamps + host flat/hierarchy select med/p95. Not image/FPS; shadows stay full mesh.',
      };
      await save('gpu-report.json', JSON.stringify(report, null, 2));
      return report;
    } finally {
      if (scoped) try { await device.popErrorScope(); } catch { /* cleanup */ }
      try { await device.queue.onSubmittedWorkDone(); } catch { /* cleanup fence */ }
      try { rigid?.dispose(); } catch { /* cleanup */ }
      for (const r of owned) try { r.destroy(); } catch { /* cleanup */ }
      closing = true;
      device.removeEventListener('uncapturederror', onError);
      device.destroy();
    }
  });
}

export async function run(argv) {
  const packedVisible = argv.includes('--packed-visible');
  const args = argv.filter(a => a !== '--packed-visible');
  const output = args[0];
  const dawn = args[1];
  assert.ok(typeof output === 'string' && isAbsolute(output), 'Absolute output directory required');
  await mkdir(output, { recursive: true });

  if (packedVisible) {
    const scope = { window: {} };
    for (const name of ['engine/world.js', 'engine/scene.js', 'engine/terrain/runtime-patch.js', 'engine/character/math.js']) {
      const source = await readFile(new URL('../' + name, import.meta.url), 'utf8');
      vm.runInNewContext(source, scope, { filename: name });
    }
    const apis = scope.window;
    const { forest } = createForestScene({
      apis, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
      normalize3: apis.EngineWorld.normalize3, sceneSeed: 42,
    });
    const poses = packedVisiblePoses(forest);
    const revision = sourceRevision();
    const mesh = treesOnlyMesh(forest);
    const trees = forest.trees.map((t, id) => ({ ...t, id }));
    const units = buildForestVisibleUnits({ mesh, trees });
    const hierarchy = buildForestVisibleHierarchy(units);
    const cpuReport = {
      mode: 'packed-visible-ranges-hierarchy',
      revision,
      treeCount: trees.length,
      unitCount: units.length,
      indexCount: mesh.indices.length,
      indexedTriangles: mesh.indices.length / 3,
      hierarchyBake: hierarchy.bake,
      poses: poses.map(p => p.name),
      timingProtocol: {
        warmEach: WARM_EACH,
        pattern: ['full', 'ranges', 'ranges', 'full', 'full', 'ranges'],
        seriesRepeats: SERIES_REPEATS,
        batchDraws: BATCH_DRAWS,
        clearDepthPerDraw: true,
        quantumNs: TIMER_QUANTUM_NS,
        hostCpuIsolatedFromFences: true,
        compareFlatVsHierarchy: true,
        fpsClaimed: false,
      },
      scope: 'QA packed frustum ranges (hierarchy select, flat oracle) vs full trees-only rigid draw with GPU batch timestamps + host flat/hierarchy select/encode. No shadow cull, host default, FPS, or MetalFX claim.',
    };
    await writeFile(join(output, 'fixture.json'), JSON.stringify(cpuReport, null, 2), { flag: 'wx' });
    const base = {
      executionPassed: true,
      runtimeVerified: false,
      revision,
      fixture: cpuReport,
      unresolvedRuntimeGates: [
        'Dawn offscreen packed-visible (requires absolute Dawn webgpu index.js)',
        'image acceptance',
        'isolated draw-time acceptance',
        'frame admission / host wiring',
        'shadow caster path remains full mesh',
        'native/Vulkan/MetalFX parity',
        'FPS',
      ],
    };
    if (!dawn) {
      await writeFile(join(output, 'report.json'), JSON.stringify({
        ...base,
        note: 'CPU packed units built; GPU runtime unverified (no dawn argument).',
      }, null, 2), { flag: 'wx' });
      return { ...base, note: 'runtime unverified' };
    }
    assert.ok(isAbsolute(dawn), 'Dawn path must be absolute when provided');
    try {
      const gpu = await drawPackedVisible({ dawn, output, forest, apis, poses, revision });
      const report = {
        ...base,
        runtimeVerified: true,
        unresolvedRuntimeGates: base.unresolvedRuntimeGates.filter(g => !g.startsWith('Dawn')),
        gpu,
      };
      await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
      return report;
    } catch (error) {
      const report = {
        ...base,
        runtimeVerified: false,
        gpuError: String(error?.stack ?? error),
        note: 'CPU units ok; GPU packed-visible path failed — runtime unverified',
      };
      await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
      return report;
    }
  }

  const cpu = await buildCpuFixture(output);
  const base = {
    executionPassed: true,
    runtimeVerified: false,
    revision: cpu.revision,
    fixture: cpu.fixture,
    pins: cpu.pins,
    unresolvedRuntimeGates: [
      'Dawn offscreen A/B (requires absolute Dawn webgpu index.js)',
      'image acceptance',
      'isolated draw-time acceptance',
      'shadow LOD',
      'frame admission / host wiring',
      'native/Vulkan/MetalFX parity',
      'FPS',
    ],
  };
  if (!dawn) {
    await writeFile(join(output, 'report.json'), JSON.stringify({
      ...base,
      note: 'CPU drawable meshes assembled; GPU runtime unverified (no dawn.node argument).',
    }, null, 2), { flag: 'wx' });
    selectorDispose(cpu);
    return { ...base, note: 'runtime unverified' };
  }
  assert.ok(isAbsolute(dawn), 'Dawn path must be absolute when provided');
  try {
    const gpu = await drawPair({ dawn, output, cpu });
    const report = {
      ...base,
      runtimeVerified: true,
      unresolvedRuntimeGates: base.unresolvedRuntimeGates.filter(g => !g.startsWith('Dawn')),
      gpu,
    };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    return report;
  } catch (error) {
    selectorDispose(cpu);
    const report = {
      ...base,
      runtimeVerified: false,
      gpuError: String(error?.stack ?? error),
      note: 'CPU meshes ok; GPU path failed — runtime unverified',
    };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    return report;
  }
}

function selectorDispose(cpu) {
  try { cpu?.selector?.dispose?.(); } catch { /* ignore */ }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({
    mode: r.fixture?.mode ?? r.gpu?.mode ?? 'distance-proxy',
    runtimeVerified: r.runtimeVerified,
    revision: r.revision,
    controlTriangles: r.fixture?.controlTriangles ?? null,
    unitCount: r.fixture?.unitCount ?? r.gpu?.unitCount ?? null,
    ordinaryWork: r.gpu?.ordinaryWork ?? null,
    hostCpu: r.gpu?.hostCpu ? {
      hierarchyBakeMs: r.gpu.hostCpu.hierarchyBake?.bakeMs ?? null,
      selectionFlatMedianMs: r.gpu.hostCpu.selectionFlat?.medianMs ?? null,
      selectionFlatP95Ms: r.gpu.hostCpu.selectionFlat?.p95Ms ?? null,
      selectionHierarchyMedianMs: r.gpu.hostCpu.selectionHierarchy?.medianMs ?? null,
      selectionHierarchyP95Ms: r.gpu.hostCpu.selectionHierarchy?.p95Ms ?? null,
      selectionMedianMs: r.gpu.hostCpu.selection.medianMs,
      selectionP95Ms: r.gpu.hostCpu.selection.p95Ms,
      encodeFullMedianMs: r.gpu.hostCpu.encodeFull.medianMs,
      encodeFullP95Ms: r.gpu.hostCpu.encodeFull.p95Ms,
      encodeRangesMedianMs: r.gpu.hostCpu.encodeRanges.medianMs,
      encodeRangesP95Ms: r.gpu.hostCpu.encodeRanges.p95Ms,
      targetMedianMs: r.gpu.hostCpu.targetMedianMs ?? 0.3,
    } : null,
    denseGridCpuStress: r.gpu?.denseGridCpuStress ? {
      unitCount: r.gpu.denseGridCpuStress.unitCount,
      flatMedianMs: r.gpu.denseGridCpuStress.selectionFlat.medianMs,
      hierarchyMedianMs: r.gpu.denseGridCpuStress.selectionHierarchy.medianMs,
      visitedNodes: r.gpu.denseGridCpuStress.visitedNodes,
      testedUnits: r.gpu.denseGridCpuStress.testedUnits,
    } : null,
    timing: r.gpu?.timing ? (
      r.gpu.timing.full ? {
        fullMedianNs: r.gpu.timing.full.medianNs,
        fullP95Ns: r.gpu.timing.full.p95Ns,
        rangesMedianNs: r.gpu.timing.ranges.medianNs,
        rangesP95Ns: r.gpu.timing.ranges.p95Ns,
        fullZeros: r.gpu.timing.full.zeroCount,
        rangesZeros: r.gpu.timing.ranges.zeroCount,
        batchDraws: r.gpu.timing.batchDraws,
        quantumNs: r.gpu.timing.quantumNs,
        work: r.gpu.timing.work,
      } : {
        canonicalMedianNs: r.gpu.timing.canonical.medianNs,
        candidateMedianNs: r.gpu.timing.candidate.medianNs,
        canonicalZeros: r.gpu.timing.canonical.zeroCount,
        candidateZeros: r.gpu.timing.candidate.zeroCount,
        batchDraws: r.gpu.timing.batchDraws,
        quantumNs: r.gpu.timing.quantumNs,
      }
    ) : null,
    denseStress: r.gpu?.denseStress ?? null,
    poses: r.gpu?.poseReports?.map(p => ({
      name: p.pose,
      ranges: p.rangeCount,
      selected: p.selectedUnitCount,
      fullEqualRanges: p.fullEqualRanges ?? null,
      colorShaEqual: p.colorShaEqual,
      hitShaEqual: p.hitShaEqual,
      fallback: p.fallback,
      draws: p.work?.ranges?.drawCount ?? null,
      indexedTriangles: p.work?.ranges?.indexedTriangles ?? null,
    })) ?? r.gpu?.poseQuality?.map(p => ({
      name: p.pose,
      preserved: p.silhouette.preservedOfCanonical,
      falseFill: p.silhouette.groupHullFalseFill,
      lost: p.silhouette.silhouetteLost,
    })) ?? r.fixture?.poses?.map(p => (typeof p === 'string' ? { name: p } : { name: p.pose, stats: p.stats, counts: p.counts })),
    note: r.note ?? null,
    gpuError: r.gpuError ?? null,
  }, null, 2))).catch(e => { console.error(e); process.exitCode = 1; });
}

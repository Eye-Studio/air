/**
 * QA harness: canonical trees-only rigid draw vs distance-LOD candidate.
 * Usage:
 *   node tools/forest-distance-proxy-gpu.mjs <absolute-output> [absolute-webgpu-index.js]
 * CPU assembly/stats always run. GPU A/B runs only when Dawn webgpu ESM loads.
 * Timestamps use beginRenderPass.timestampWrites (Dawn 0.62 rejects writeTimestamp).
 * No host defaults, deploy, servers, or user-tab wiring.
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
import { createStaticWorldLayer } from '../engine/render/static-world-layer.mjs';
import { packRigidVertices } from '../rhi/rigid-surface-pass.mjs';
import { createRigidProPass } from '../rhi/rigid-pro-pass.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './helpers/half-float.mjs';

const W = 640, H = 360;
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
  selector.dispose();
  return {
    pins, fixture, forest, apis, trees, builder, control, primary, poses, revision,
  };
}

async function drawPair({ dawn, output, cpu }) {
  const { forest, apis, control, primary, poses, revision } = cpu;
  const api = await import(pathToFileURL(dawn).href);
  Object.assign(globalThis, api.globals);
  const pose = poses[0];
  const pitch = pose.pitchDeg * Math.PI / 180;
  const cameraLocal = pose.cameraLocal;
  const localForward = [0, -Math.sin(pitch), Math.cos(pitch)];
  const localUp = [0, Math.cos(pitch), Math.sin(pitch)];
  const axes = forest.axes;
  const xyz = v => ({ x: v[0], y: v[1], z: v[2] });
  const world = v => axes[0].map((_, i) => axes.reduce((s, a, k) => s + a[i] * v[k], 0));
  const view = {
    renderOrigin: { ...forest.anchor },
    camPos: xyz(world(cameraLocal)),
    camRight: xyz(axes[0]),
    camUp: xyz(world(localUp)),
    camForward: xyz(world(localForward)),
    width: W, height: H, x: 0, y: 0, viewId: pose.name,
  };
  const sunRaw = world([-0.35, 0.8, -0.45]);
  const sunLength = Math.hypot(...sunRaw);
  const frame = {
    fov: 80, renderWidth: W, renderHeight: H, resetMotionBlur: true,
    enableSun: true, sunIntensity: 8, sunDir: xyz(sunRaw.map(v => v / sunLength)),
  };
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
      const bg = new Float32Array(28);
      new Uint32Array(bg.buffer).set([W, H, 0, 0]);
      bg.set([...cameraLocal, 0], 4); bg.set(localForward, 8); bg.set([1, 0, 0], 12); bg.set(localUp, 16);
      bg[20] = Math.tan(frame.fov * Math.PI / 360); bg.set(axes[1], 24);
      const uniform = own(device.createBuffer({ size: bg.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      device.queue.writeBuffer(uniform, 0, bg);
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          ...([color, hit, material].map((t, i) => ({ binding: i + 1, resource: t.createView() }))),
        ],
      });
      rigid = await createRigidProPass(device, { frontFace: 'ccw' });
      const layer = createStaticWorldLayer({
        mesh: control,
        anchor: ['x', 'y', 'z'].map(k => forest.anchor[k]),
        axes,
        makeViewProjection: (v, fov, aspect) => apis.EngineCharacterMath.mat4ViewProjRayMatch(new Float32Array(16), v.camRight, v.camUp, v.camForward, fov, aspect, 1),
      });
      const ticket = layer.captureFrame();
      const [draw] = ticket.createForView(view, frame);
      const controlHandle = rigid.upload(control, palette.createView(), sampler);
      const candidateHandle = rigid.upload(primary.combinedMesh, palette.createView(), sampler);
      // Dawn 0.62 rejects encoder.writeTimestamp; inject pass timestampWrites instead.
      // Resolve destination uses a 256B-aligned buffer; each measured draw serializes
      // resolve+readback at fixed offset 0 (no multi-slot packing).
      const querySet = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const queryResolve = own(device.createBuffer({
        size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }));
      const queryRead = own(device.createBuffer({
        size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      }));

      const wrapRigidTimestamps = (raw, enabled) => {
        const state = { stamped: false };
        if (!enabled) return { encoder: raw, state };
        const encoder = new Proxy(raw, {
          get(target, key) {
            if (key === 'beginRenderPass') {
              return (descriptor) => {
                const d = descriptor ?? {};
                if (d.label === 'rigid-pro-surface' && !state.stamped) {
                  state.stamped = true;
                  return target.beginRenderPass({
                    ...d,
                    timestampWrites: {
                      querySet,
                      beginningOfPassWriteIndex: 0,
                      endOfPassWriteIndex: 1,
                    },
                  });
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

      const drawOnce = async (label, handle, { measure = false } = {}) => {
        const raw = device.createCommandEncoder({ label });
        const { encoder, state } = wrapRigidTimestamps(raw, measure);
        const p = encoder.beginComputePass();
        p.setPipeline(pipeline); p.setBindGroup(0, group); p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); p.end();
        rigid.beginFrame();
        rigid.encode(encoder, handle, {
          frame: draw.frame,
          viewport: { x: 0, y: 0, width: W, height: H },
          colorView: color.createView(), hitView: hit.createView(), materialView: material.createView(),
          sceneHitView: emptySceneHit.createView(), depthView: depth.createView(), clearDepth: true,
        });
        if (measure && !state.stamped) {
          throw Error('timestampWrites were not injected around rigid-pro-surface beginRenderPass');
        }
        const colorRead = own(device.createBuffer({ size: W * H * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        const hitRead = own(device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
        encoder.copyTextureToBuffer({ texture: color }, { buffer: colorRead, bytesPerRow: W * 8 }, [W, H]);
        encoder.copyTextureToBuffer({ texture: hit }, { buffer: hitRead, bytesPerRow: W * 16 }, [W, H]);
        if (measure) {
          // Fixed zero resolve offset into 256-aligned QUERY_RESOLVE buffer; serialize readback.
          raw.resolveQuerySet(querySet, 0, 2, queryResolve, 0);
          raw.copyBufferToBuffer(queryResolve, 0, queryRead, 0, 16);
        }
        device.queue.submit([raw.finish()]);
        await device.queue.onSubmittedWorkDone();
        await colorRead.mapAsync(GPUMapMode.READ);
        await hitRead.mapAsync(GPUMapMode.READ);
        const colorBytes = Buffer.from(new Uint8Array(colorRead.getMappedRange()));
        const hitBytes = Buffer.from(new Uint8Array(hitRead.getMappedRange()));
        colorRead.unmap(); hitRead.unmap();
        let hits = 0;
        for (let i = 0; i < W * H; i++) if (hitBytes.readFloatLE(i * 16 + 12) > 0) hits++;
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
        let rigidDrawNs = null;
        if (measure) {
          await queryRead.mapAsync(GPUMapMode.READ);
          const t = Buffer.from(queryRead.getMappedRange().slice(0));
          queryRead.unmap();
          await save(`${label}-timestamps.bin`, t);
          const begin = t.readBigUInt64LE(0);
          const end = t.readBigUInt64LE(8);
          assert.ok(end >= begin, `${label} timestamp end < begin`);
          rigidDrawNs = Number(end - begin);
        }
        return { hits, colorSha: sha(colorBytes), hitSha: sha(hitBytes), rigidDrawNs };
      };

      // Warm once (untimed), then serialize measured canonical/candidate with fence+readback.
      await drawOnce('warm-control', controlHandle, { measure: false });
      const controlDraw = await drawOnce('canonical', controlHandle, { measure: true });
      const candidateDraw = await drawOnce('candidate', candidateHandle, { measure: true });
      const drawTimesNs = {
        canonical: controlDraw.rigidDrawNs,
        candidate: candidateDraw.rigidDrawNs,
        unit: 'ns',
        timestampQuery: true,
        method: 'beginRenderPass.timestampWrites + resolve offset 0 into 256B QUERY_RESOLVE + serialized MAP_READ',
      };
      assert.ok(Number.isFinite(drawTimesNs.canonical) && drawTimesNs.canonical > 0);
      assert.ok(Number.isFinite(drawTimesNs.candidate) && drawTimesNs.candidate > 0);
      // Imagery silhouette: positive hit-distance pixels must remain non-vacuous for both draws.
      assert.ok(controlDraw.hits > 0 && candidateDraw.hits > 0, 'vacuous silhouette (zero positive hit pixels)');
      const validation = await device.popErrorScope(); scoped = false;
      assert.equal(validation, null, validation?.message);
      assert.deepEqual(errors, []);
      ticket.commit();
      layer.dispose();
      const report = {
        runtimeVerified: true,
        revision,
        adapter: adapter.info.description,
        pose: pose.name,
        triangles: {
          canonical: control.triangleCount,
          candidate: primary.stats.candidateTriangles,
          near: primary.stats.nearTriangles,
          middle: primary.stats.middleTriangles,
          farHull: primary.stats.farTriangles,
        },
        images: {
          canonical: { hits: controlDraw.hits, colorSha: controlDraw.colorSha, hitSha: controlDraw.hitSha },
          candidate: { hits: candidateDraw.hits, colorSha: candidateDraw.colorSha, hitSha: candidateDraw.hitSha },
        },
        silhouette: {
          canonicalHits: controlDraw.hits,
          candidateHits: candidateDraw.hits,
          hitShaEqual: controlDraw.hitSha === candidateDraw.hitSha,
          colorShaEqual: controlDraw.colorSha === candidateDraw.colorSha,
          nonVacuous: true,
        },
        drawTimesNs,
        representations: primary.representations,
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
  const output = argv[0];
  const dawn = argv[1];
  assert.ok(typeof output === 'string' && isAbsolute(output), 'Absolute output directory required');
  await mkdir(output, { recursive: true });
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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({
    runtimeVerified: r.runtimeVerified,
    revision: r.revision,
    controlTriangles: r.fixture?.controlTriangles,
    poses: r.fixture?.poses?.map(p => ({ name: p.pose, stats: p.stats, counts: p.counts })),
    note: r.note ?? null,
  }, null, 2))).catch(e => { console.error(e); process.exitCode = 1; });
}

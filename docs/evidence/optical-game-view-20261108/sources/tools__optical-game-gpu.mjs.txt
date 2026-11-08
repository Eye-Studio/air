import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createOpticalGameController } from '../env/browser/optical-game.mjs';
import { createCharacterOpticalPoseHistory } from '../engine/character/optical-pose-history.mjs';
import { createWebGPUOpticalCharacterInputs } from '../rhi/webgpu-optical-character-inputs.mjs';
import { createWebGPUOpticalView } from '../rhi/webgpu-optical-view.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const xyz = a => ({ x: a[0], y: a[1], z: a[2] });
export async function run([dawn, output, width = '96', height = '64']) {
  const W = Number(width), H = Number(height), N = W * H;
  assert.ok((W === 96 && H === 64) || (W === 512 && H === 320), 'Explicit controlled image extent required');
  const displayRow = Math.ceil(W * 4 / 256) * 256;
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  await save('tool-source.mjs.txt', await readFile(new URL(import.meta.url)));
  for (const path of ['env/browser/optical-game.mjs', 'rhi/webgpu-optical-view.mjs', 'engine/render/optical-scene-support.mjs',
    'engine/render/optical-reactive-plan.mjs', 'engine/character/optical-pose-history.mjs', 'rhi/webgpu-optical-character-inputs.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const root = new URL('../docs/evidence/optical-live-graph-20261108/', import.meta.url);
  const indexBytes = await readFile(new URL('index.json', root)), index = JSON.parse(indexBytes); await save('input-index.json', indexBytes);
  const input = async name => {
    const p = index.artifacts[name]; assert.ok(p, name); const url = new URL(p.file, root);
    assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url); assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
    const b = p.compressed ? gunzipSync(stored) : stored; assert.equal(b.length, p.bytes); assert.equal(sha(b), p.sha256);
    await save('input-' + name, b); return b;
  };
  const uniform = await input('input-scene-uniform.bin'), sphereBytes = await input('scene-spheres.bin'), boxBytes = await input('scene-boxes.bin');
  assert.equal(uniform.length, 512);
  const mesh = await input('pose0-packet.bin'), positionsBytes = await input('pose0-positions.bin'), indicesBytes = await input('indices.bin');
  const positions = new Float32Array(positionsBytes.buffer.slice(positionsBytes.byteOffset, positionsBytes.byteOffset + positionsBytes.length));
  const indices = new Uint32Array(indicesBytes.buffer.slice(indicesBytes.byteOffset, indicesBytes.byteOffset + indicesBytes.length));
  assert.equal(indices.length / 3, 94800); assert.equal(positions.length, 65691 * 3);
  const nodes = (mesh.length / 4 - indices.length / 3 * 16) / 8; assert.ok(Number.isInteger(nodes) && nodes > 0);
  const positionWords = new Uint32Array(positions.buffer);
  for (let t = 0; t < indices.length / 3; t++) for (let v = 0; v < 3; v++) for (let c = 0; c < 3; c++)
    assert.equal(mesh.readUInt32LE((nodes * 8 + t * 16 + v * 3 + c) * 4), positionWords[indices[t * 3 + v] * 3 + c], 'archived posed vertices must match full BVH');
  // These archived positions are already posed/world-relative, exactly as the
  // archived BVH packet. Identity root avoids applying the FBX root twice.
  const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const set = (word, values) => values.forEach((v, i) => uniform.writeFloatLE(v, (word + i) * 4));
  set(0, [W, H, 0, 0]); set(4, [0, 0, 0, 60]); set(10, [.3, 4]);
  set(12, [0, 1, 1, 1]); set(16, [1, 1, 1, 3]); set(20, [0, 1, 0, 1]);
  set(24, [30, 0, 0, 3]); set(31, [1]); set(32, [0, 1, 1, 3]); set(40, [0, 1, 0, 0]); set(44, [0]);
  set(54, [0, 0]); set(56, [0, -1000, 0, 0]); set(64, [0]);
  set(72, [0, 0, 1, 0]); set(76, [1, 0, 0, 0]); set(80, [0, 1, 0, 1]);
  set(90, [0, .05]); set(97, [0, -nodes, nodes * 8]); set(107, [0]);
  const scene = { sphereCount: 3, boxCount: 1, lineLightCount: 0, motionValid: true };
  for (const [key, length] of [['centers', 9], ['prevCenters', 9], ['radii', 3], ['emissions', 3], ['boxCenters', 3], ['boxAxes', 9], ['boxHalves', 3],
    ['lineLightP0', 0], ['lineLightP1', 0], ['lineLightMeta', 0]]) scene[key] = new Float32Array(length);
  for (let i = 0; i < 3; i++) {
    for (let c = 0; c < 3; c++) { scene.centers[i * 3 + c] = sphereBytes.readFloatLE((i * 16 + c) * 4); scene.prevCenters[i * 3 + c] = scene.centers[i * 3 + c]; }
    scene.radii[i] = sphereBytes.readFloatLE((i * 16 + 3) * 4); scene.emissions[i] = sphereBytes.readFloatLE((i * 16 + 9) * 4);
  }
  for (let c = 0; c < 3; c++) { scene.boxCenters[c] = boxBytes.readFloatLE(c * 4); scene.boxHalves[c] = boxBytes.readFloatLE([3, 7, 11][c] * 4); }
  for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) scene.boxAxes[a * 3 + c] = boxBytes.readFloatLE((4 + a * 4 + c) * 4);
  set(88, [0, 0, 0, .05]); set(99, [nodes * 8]);
  await save('scene-uniform.bin', uniform);
  await save('packed-scene.json', JSON.stringify(Object.fromEntries(Object.entries(scene).map(([k, v]) => [k, ArrayBuffer.isView(v) ? [...v] : v])), null, 2));
  const sceneData = new Map([[0, uniform], [1, sphereBytes], [6, boxBytes], [7, mesh]]);
  for (const b of [12, 16, 17]) sceneData.set(b, await input(`input-scene-binding${b}.bin`));
  const textures = []; for (const [binding, role] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) textures.push({ binding, png: PNG.sync.read(await input(`texture-${role}.png`)) });
  const h = await loadRayTransport('glass'), api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], errors = [], own = r => (resources.push(r), r); let view, controller, inputs, poseHistory, pendingPose, preparation, closing = false, failure;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    try {
      const buffers = new Map([...sceneData].map(([b, bytes]) => [b, buffer(bytes, GPUBufferUsage.COPY_DST | (b === 0 ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE))]));
      const mapped = new Map();
      for (const { binding, png } of textures) {
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })), pixels = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(pixels, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        device.queue.writeTexture({ texture: t }, pixels, { bytesPerRow: png.width * 4 }, [png.width, png.height]); mapped.set(binding, t.createView());
      }
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      const dummyBytes = await input('input-dummy-texture.bin'); device.queue.writeTexture({ texture: dummy }, dummyBytes, { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const layout = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(buffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } } : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sceneGroup = device.createBindGroup({ layout, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: buffers.has(binding) ? { buffer: buffers.get(binding) } : binding === 2 ? sampler : mapped.get(binding) ?? dummy.createView() })) });
      const outputTexture = () => own(device.createTexture({ size: [W, H], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }));
      const target = outputTexture(), focus = outputTexture();
      inputs = createWebGPUOpticalCharacterInputs({ device }); poseHistory = createCharacterOpticalPoseHistory({ indices, vertexCount: positions.length / 3 });
      const character = {
        prepareOpticalGeometry: options => poseHistory.prepare(options),
        createOpticalGeometrySnapshot({ generation }) { pendingPose = poseHistory.snapshot({ positions, modelMatrix: model, renderOrigin: { x: 0, y: 0, z: 0 }, generation }); return pendingPose; }
      };
      const rhi = { backend: 'webgpu',
        prepareOpticalView({ enabled, width, height, features, maxBytes }) {
          preparation = (async () => {
            if (!enabled) { await view?.dispose(); await inputs.prepare(); view = null; return false; }
            await inputs.prepare({ enabled: true });
            view = createWebGPUOpticalView({ root: h.window, device, sceneLayout: layout, width, height, features, maxBytes,
              params: { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false },
              saveSource: (name, code) => save(name + '.wgsl', code) });
            return view.prepare({ enabled: true });
          })(); preparation.catch(() => {}); return preparation;
        },
        getOpticalViewStatus() { return { ready: view?.getStatus().ready === true && inputs.getStatus().ready,
          character: inputs.getStatus(), view: view?.getStatus() ?? null }; }
      };
      controller = createOpticalGameController();
      const options = { rhi, character, sceneMode: 'lab-room', visible: true, width: W, height: H, stereo: false, compare: false,
        frameGeneration: false, solverMode: 0, dofMode: 3, aperture: .3, reflections: true, glossy: true,
        forced: false, clouds: false, water: false, rigid: false };
      assert.equal(controller.beforeUpdate(options), false);
      // Let the controller issue its one preparation request; no polling/retry.
      await Promise.resolve(); assert.ok(preparation); await preparation; await new Promise(resolve => setImmediate(resolve));
      const transfer = h.builder.functionRange(h.ray.createRayFinishToneWGSL(), 'displayTransfer').text;
      const displaySource = `@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var output:texture_storage_2d<rgba8unorm,write>;
${transfer}
@compute @workgroup_size(8,8) fn qaDisplay(@builtin(global_invocation_id) gid:vec3u) {
  if(any(gid.xy>=textureDimensions(output))){return;}
  textureStore(output,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));
}`;
      await save('display-transfer.wgsl', displaySource);
      const displayModule = device.createShaderModule({ code: displaySource });
      assert.deepEqual((await displayModule.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const displayPipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: displayModule, entryPoint: 'qaDisplay' } });
      const displayTexture = own(device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
      const displayGroup = device.createBindGroup({ layout: displayPipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: target.createView() }, { binding: 1, resource: displayTexture.createView() }] });
      const records = [], captured = new Set([1, 16, 64]);
      for (let frameNumber = 1; frameNumber <= 64; frameNumber++) {
        assert.equal(controller.beforeUpdate(options), true); assert.equal(controller.canPresent(), true);
        const pose = controller.snapshotAfterUpdate();
        const baseFrame = { renderWidth: W, renderHeight: H, fov: 60, aperture: .3, focusDist: 4, dofMode: 3,
          characterInRayScene: true, enableReflections: 1, enableSun: 0, sunIntensity: 0,
          playerLightPos: xyz([0, 1, 1]), playerLightIntensity: 3, playerLightSpot: { lampRadius: .05 } };
        const packet = { render: { baseFrame, scene, views: [{ camPos: xyz([0, 0, 0]), renderOrigin: xyz([0, 0, 0]),
          camForward: xyz([0, 0, 1]), camRight: xyz([1, 0, 0]), camUp: xyz([0, 1, 0]) }], skipSceneRender: false, rigidDraw: null } };
        const optical = controller.buildPacket(packet, { transportKey: 'fixed-authenticated-point-scene-v1' });
        assert.equal(optical.reactivePlan.global, frameNumber === 1, 'static warm frames must not be FULL');
        const previousGeometrySha256 = sha(Buffer.from(pose.previousGeometry.data.buffer, pose.previousGeometry.data.byteOffset, pose.previousGeometry.data.byteLength));
        if (frameNumber === 1) await save('first-previous-geometry.bin', pose.previousGeometry.data);
        set(108, [0, 0, 0, 60]); set(112, [0, 0, 1, frameNumber > 1 ? 1 : 0]); set(116, [1, 0, 0, -1]); set(120, [0, 1, 0, 0]);
        device.queue.writeBuffer(buffers.get(0), 0, uniform);
        if (captured.has(frameNumber)) await save(`frame${frameNumber}-uniform.bin`, uniform);
        device.pushErrorScope('validation'); const encoder = device.createCommandEncoder();
        let inputTicket, ticket, submitted = false;
        try {
          inputTicket = inputs.stage({ encoder, pose, staticWorld: optical.staticWorld, spheres: optical.spheres });
          ticket = view.encode({ encoder, sceneGroup, frame: optical.frame, sequence: optical.sequence, reactivePlan: optical.reactivePlan,
            previousGeometryBuffer: inputTicket.previousGeometryBuffer, guidePolicyBuffer: inputTicket.guidePolicyBuffer,
            scene: target, focus, eyeOffsetX: 0, postDof: false, postTemporal: false, lateRaster: false });
          let displayRead;
          if (captured.has(frameNumber)) {
            const p = encoder.beginComputePass(); p.setPipeline(displayPipeline); p.setBindGroup(0, displayGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end();
            displayRead = buffer(displayRow * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
            encoder.copyTextureToBuffer({ texture: displayTexture }, { buffer: displayRead, bytesPerRow: displayRow }, [W, H]);
          }
          const reads = captured.has(frameNumber) ? [['scene', target], ['focus', focus], ['resolved', ticket.output]].map(([name, t]) => {
            const b = buffer(N * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
            encoder.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: W * 8 }, [W, H]); return { name, b }; }) : [];
          device.queue.submit([encoder.finish()]); submitted = true;
          await Promise.all([ticket.afterSubmit(device.popErrorScope()), inputTicket.afterSubmit(encoder)]);
          pendingPose.commit(); pendingPose = null; controller.commit();
          for (const { name, b } of reads) {
            await b.mapAsync(GPUMapMode.READ); let raw; try { raw = Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); }
            for (let i = 0; i < N * 4; i++) assert.ok(Number.isFinite(decodeHalf(raw.readUInt16LE(i * 2))), `${name} finite`);
            if (name === 'scene') for (let p = 0; p < N; p++) assert.equal(raw.readUInt16LE(p * 8 + 6), 0);
            if (name === 'focus') for (let p = 0; p < N; p++) assert.equal(raw.readUInt16LE(p * 8), 0);
            await save(`frame${frameNumber}-${name}.bin`, raw);
          }
          if (displayRead) {
            await displayRead.mapAsync(GPUMapMode.READ); const png = new PNG({ width: W, height: H });
            try { const raw = new Uint8Array(displayRead.getMappedRange()); for (let y = 0; y < H; y++) png.data.set(raw.subarray(y * displayRow, y * displayRow + W * 4), y * W * 4); }
            finally { displayRead.unmap(); } await save(`frame${frameNumber}.png`, PNG.sync.write(png));
          }
          records.push({ frame: frameNumber, sequence: { ...optical.sequence }, previousGeometrySha256,
            controller: controller.getStatus(), view: view.getStatus(), inputs: inputs.getStatus() });
        } catch (error) {
          if (!submitted) { ticket?.discard(); inputTicket?.discard(); pendingPose?.discard(); pendingPose = null; controller.discard(); await device.popErrorScope(); }
          throw error;
        }
      }
      assert.equal(new Set(records.map(r => r.sequence.sampleIndex)).size, 64); assert.deepEqual(errors, []);
      const beforeDispose = view.getStatus(); controller.dispose(); await view.dispose(); await inputs.dispose(); poseHistory.dispose();
      return { executionPassed: true, width: W, height: H, frames: 64, records, beforeDispose, afterDispose: view.getStatus(),
        characterInputsAfter: inputs.getStatus(), errors, retainedHdrInputs: false, cameraTranslationCase: 'not executed; this tool qualifies static controller routing only',
        qualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false,
        scope: 'Controlled real controller -> optical view -> presentation; fresh physical HDR, not ordinary browser/RHI execution, moving-scene acceptance or FPS.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const action of [() => controller?.dispose(), () => view?.dispose(), () => inputs?.dispose(), () => poseHistory?.dispose()])
        try { await action(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const r of resources.reverse()) try { r.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Optical game device-loss deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      try { device.removeEventListener('uncapturederror', listener); } catch (e) { cleanup.push(e); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Optical game cleanup');
    }
  });
  assert.ok(Object.values(pins).reduce((n, p) => n + p.bytes, 0) < 256 * 1024 ** 2, 'Bounded artifact payload');
  await save('report.json', JSON.stringify({ ...report, pins }, null, 2)); return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });

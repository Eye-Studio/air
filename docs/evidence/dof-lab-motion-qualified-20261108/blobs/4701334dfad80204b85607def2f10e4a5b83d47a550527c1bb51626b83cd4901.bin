import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';
import { PNG } from 'pngjs';
import { loadOpticalLabMotionFrames } from './helpers/optical-lab-motion-frames.mjs';
import { createOpticalLabMotionHost } from './helpers/optical-lab-motion-host.mjs';
import { createRayOutputMotionWGSL } from '../shaders/webgpu/ray-output-motion.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { postMixHalfBounds } from './dof-reactive-gpu.mjs';

const W = 512, H = 320, N = W * H;
const sha = b => createHash('sha256').update(b).digest('hex');
const MASK_COPY = `@group(0) @binding(0) var sourceMask:texture_2d<f32>;
@group(0) @binding(1) var outputMask:texture_storage_2d<rgba8unorm,write>;
@compute @workgroup_size(8,8) fn copyMain(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(outputMask))){return;}
textureStore(outputMask,vec2i(gid.xy),textureLoad(sourceMask,vec2i(gid.xy),0));}`;

export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, readbacks = {};
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const raw = async (name, bytes) => {
    const file = name + '.gz'; await save(file, gzipSync(bytes, { level: 3 }));
    readbacks[name] = { file, bytes: bytes.length, sha256: sha(bytes) };
  };
  await save('tool-source.mjs.txt', await readFile(new URL(import.meta.url)));
  for (const path of ['tools/helpers/optical-lab-motion-frames.mjs', 'tools/helpers/optical-lab-motion-host.mjs',
    'shaders/webgpu/ray-output-motion.mjs', 'rhi/webgpu-dof-owner.mjs', 'shaders/webgpu/post.js'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const fixture = await loadOpticalLabMotionFrames();
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    const adapterInfo = Object.fromEntries(['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter'].map(k => [k, adapter.info[k]]));
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => (resources.push(r), r), errors = [], cleanupErrors = [];
    let host, owner, frameTicket, frameSubmitted = false, ownerFrame = 'none', closing = false, failure, scoped = true;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    device.pushErrorScope('validation');
    const texture = (format = 'rgba16float', width = W, height = H) => own(device.createTexture({ size: [width, height], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const buffer = (size, usage) => own(device.createBuffer({ size, usage }));
    const mapped = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); } };
    try {
      host = await createOpticalLabMotionHost({ device, save, indices: fixture.indices, vertexCount: fixture.frames[0].positions.length / 3 });
      const { h, params } = host, ray = h.ray;
      vm.runInNewContext(await readFile(new URL('../shaders/webgpu/post.js', import.meta.url), 'utf8'), { window: h.window });
      const sources = { focus: createRayOutputMotionWGSL({ h, params, pass: 'focusMetadata' }),
        reactive: createRayOutputMotionWGSL({ h, params, pass: 'outputResolvedReactive' }),
        control: createRayOutputMotionWGSL({ h, params, pass: 'outputResolved' }),
        post: h.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float'), mask: MASK_COPY };
      const factories = { prefilter: ray.createRayDofCoherentPrefilterWGSL, reduce: ray.createRayDofCoherentReduceWGSL,
        gather: ray.createRayDofSplitGatherWGSL, coarseGather: ray.createRayDofSplitCoarseGatherWGSL,
        reconstruct: ray.createRayDofSplitReconstructWGSL, composite: ray.createRayDofCompositeWGSL,
        reactiveSeed: ray.createRayDofReactiveSeedWGSL, reactiveHorizontal: () => ray.createRayDofReactiveDilateWGSL('horizontal'),
        reactiveVertical: () => ray.createRayDofReactiveDilateWGSL('vertical') };
      for (const [name, factory] of Object.entries(factories)) sources[name] = factory();
      const transfer = h.builder.functionRange(ray.createRayFinishToneWGSL(), 'displayTransfer').text;
      sources.display = `@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var outputImage:texture_storage_2d<rgba8unorm,write>;
${transfer}
@compute @workgroup_size(8,8) fn displayMain(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(outputImage))){return;}
textureStore(outputImage,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));}`;
      const pipelines = {}, ioLayouts = {};
      const motionLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE,
        texture: { sampleType: 'unfilterable-float' } }] });
      for (const [id, entryPoint] of [['focus', 'focusMetadataMain'], ['reactive', 'outputMain'], ['control', 'outputMain'], ['post', 'postMain'], ['mask', 'copyMain'], ['display', 'displayMain']]) {
        await save(id + '.wgsl', sources[id]);
        const module = device.createShaderModule({ code: sources[id] });
        const info = await module.getCompilationInfo(); assert.deepEqual(info.messages.filter(m => m.type === 'error').map(m => m.message), [], id);
        let layout = 'auto';
        if (['focus', 'reactive', 'control'].includes(id)) {
          ioLayouts[id] = device.createBindGroupLayout({ entries: [
            ...[0, 1, 2, 3, ...(id === 'focus' ? [] : [5, 6]), 7].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
              storageTexture: { format: binding === 0 ? 'rgba32float' : 'rgba16float', access: binding >= 6 ? 'write-only' : 'read-only' } })),
            ...(id === 'reactive' ? [{ binding: 8, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } }] : [])] });
          layout = device.createPipelineLayout({ bindGroupLayouts: [host.sceneLayout, ioLayouts[id], motionLayout] });
        }
        pipelines[id] = await device.createComputePipelineAsync({ layout, compute: { module, entryPoint } });
      }
      for (const name of Object.keys(factories)) await save(name + '.wgsl', sources[name]);
      owner = createWebGPUDofOwner({ device, coherent: true, split: true, reactive: true, shaderFactories: factories });
      await owner.prepare({ enabled: true });
      const blurred = texture(), preFocus = texture(), mask = texture('rgba8unorm');
      const postUniform = buffer(208, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const velocity = texture('rgba16float', 32, 20); device.queue.writeTexture({ texture: velocity }, new Uint16Array(32 * 20 * 4), { bytesPerRow: 256 }, [32, 20]);
      const chains = ['reactive', 'control'].map(id => ({ id, scene: texture(), focus: texture(), post: texture(), history: texture() }));
      for (const c of chains) device.queue.writeTexture({ texture: c.history }, new Uint16Array(N * 4), { bytesPerRow: W * 8 }, [W, H]);
      const group = (pipeline, index, entries) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries });
      const postGroups = chains.map(c => group(pipelines.post, 0, [
        ...[[0, c.scene], [1, c.post], [3, c.history], [4, c.history], [5, c.focus], [6, velocity], [7, velocity]].map(([binding, t]) => ({ binding, resource: t.createView() })),
        { binding: 2, resource: { buffer: postUniform } }]));
      const reads = [8, 8, 8, 8, 8, 4].map(stride => buffer(N * stride, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ));
      const query = own(device.createQuerySet({ type: 'timestamp', count: 2 }));
      const queryResolve = buffer(256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC), queryRead = buffer(256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const display = texture('rgba8unorm'), pngRead = buffer(N * 4, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const records = [], deferred = [], previous = [null, null], capture = new Set([1, 16, 32, 48, 64]);
      let priorScene;
      const preparationError = await device.popErrorScope(); scoped = false;
      assert.equal(preparationError, null, preparationError?.message);
      for (const frame of fixture.frames) {
        device.pushErrorScope('validation'); scoped = true;
        const f = frame.frame, u = frame.uniform, post = new Float32Array(52);
        post.set([W, H], 0); post[8] = .25; post[9] = f === 1 ? 1 : 0;
        post[14] = post[19] = u.readFloatLE(7 * 4); post[15] = -1;
        post.set(frame.cameraPosition, 16); post.set([0, 0, 1], 20); post.set([1, 0, 0], 24); post.set([0, 1, 0], 28);
        post.set([108, 109, 110].map(i => u.readFloatLE(i * 4)), 32);
        post.set([0, 0, 1], 36); post.set([1, 0, 0], 40); post.set([0, 1, 0], 44); post.set([0, 0, W, H], 48);
        device.queue.writeBuffer(postUniform, 0, post); await save(`frame${f}-uniform.bin`, u); await save(`frame${f}-post-uniform.bin`, post);
        const encoder = device.createCommandEncoder();
        let p = encoder.beginComputePass({ timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0 } }); p.end();
        frameSubmitted = false; frameTicket = host.encodeFrame({ encoder, frame });
        const { primary, raw: sharp, motion } = frameTicket;
        const primaryEntries = [0, 1, 2, 3].map(binding => ({ binding, resource: primary[binding].createView() }));
        const motionGroup = id => group(pipelines[id], 2, [{ binding: 0, resource: motion.createView() }]);
        // Focus metadata is evaluated before the reactive mask, using the same
        // actual posed correspondence later written into final focus targets.
        p = encoder.beginComputePass(); p.setPipeline(pipelines.focus); p.setBindGroup(0, frameTicket.sceneGroup);
        p.setBindGroup(1, group(pipelines.focus, 1, [...primaryEntries, { binding: 7, resource: preFocus.createView() }]));
        p.setBindGroup(2, motionGroup('focus')); p.dispatchWorkgroups(W / 8, H / 8); p.end();
        owner.beginFrame(); ownerFrame = 'encoded';
        assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder, depth: primary[0], color: sharp, target: blurred,
          material: primary[2], motion: preFocus, inputRect: [0, 0, W, H], mode: 3, seed: 0,
          apertureDiameter: u.readFloatLE(40), focusDistance: u.readFloatLE(44), fovScale: Math.tan(u.readFloatLE(28) * Math.PI / 360) }), true);
        const maskView = owner.getReactiveMaskView('mono');
        const encodeChain = i => {
          const c = chains[i], finalEntries = [...primaryEntries, { binding: 5, resource: blurred.createView() },
            { binding: 6, resource: c.scene.createView() }, { binding: 7, resource: c.focus.createView() },
            ...(i === 0 ? [{ binding: 8, resource: maskView }] : [])];
          const final = encoder.beginComputePass(); final.setPipeline(pipelines[c.id]); final.setBindGroup(0, frameTicket.sceneGroup);
          final.setBindGroup(1, group(pipelines[c.id], 1, finalEntries)); final.setBindGroup(2, motionGroup(c.id)); final.dispatchWorkgroups(W / 8, H / 8); final.end();
          const pass = encoder.beginComputePass(); pass.setPipeline(pipelines.post); pass.setBindGroup(0, postGroups[i]); pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
          encoder.copyTextureToTexture({ texture: c.post }, { texture: c.history }, [W, H]);
        };
        encodeChain(0);
        p = encoder.beginComputePass({ timestampWrites: { querySet: query, endOfPassWriteIndex: 1 } }); p.end();
        // Negative control is outside the measured main transport/reconstruction/
        // reactive/post interval, and keeps its own independent history.
        encodeChain(1);
        p = encoder.beginComputePass(); p.setPipeline(pipelines.mask);
        p.setBindGroup(0, group(pipelines.mask, 0, [{ binding: 0, resource: maskView }, { binding: 1, resource: mask.createView() }])); p.dispatchWorkgroups(W / 8, H / 8); p.end();
        const sampled = [chains[0].scene, chains[0].post, chains[1].scene, chains[1].post, chains[0].focus, mask];
        sampled.forEach((t, i) => encoder.copyTextureToBuffer({ texture: t }, { buffer: reads[i], bytesPerRow: W * (i === 5 ? 4 : 8) }, [W, H]));
        if (capture.has(f)) {
          p = encoder.beginComputePass(); p.setPipeline(pipelines.display); p.setBindGroup(0, group(pipelines.display, 0,
            [{ binding: 0, resource: chains[0].post.createView() }, { binding: 1, resource: display.createView() }])); p.dispatchWorkgroups(W / 8, H / 8); p.end();
          encoder.copyTextureToBuffer({ texture: display }, { buffer: pngRead, bytesPerRow: W * 4 }, [W, H]);
        }
        encoder.resolveQuerySet(query, 0, 2, queryResolve, 0); encoder.copyBufferToBuffer(queryResolve, 0, queryRead, 0, 16);
        device.queue.submit([encoder.finish()]); frameSubmitted = true;
        const hostCompletion = frameTicket.afterSubmit();
        ownerFrame = 'submitted'; owner.afterSubmit(); ownerFrame = 'none';
        await hostCompletion; frameTicket = null;
        const packets = []; for (const r of reads) packets.push(await mapped(r));
        const times = (await mapped(queryRead)).subarray(0, 16); await save(`frame${f}-gpu-time.bin`, times);
        const frameError = await device.popErrorScope(); scoped = false;
        assert.equal(frameError, null, frameError?.message);
        const gpuNs = times.readBigUInt64LE(8) - times.readBigUInt64LE(0); assert.ok(gpuNs > 0n && gpuNs < 120000000000n);
        const pngBytes = capture.has(f) ? await mapped(pngRead) : null;
        deferred.push({ frame, packets, gpuNs: Number(gpuNs), hostState: host.getStatus(), pngBytes });
      }
      // Keep readback interpretation/compression OUT of the producer cadence.
      // The bounded 64-frame retention is about 443MiB, below the owned Job cap.
      const deferredReadbackBytes = deferred.reduce((sum, x) => sum + x.packets.reduce((n, b) => n + b.length, 0) + (x.pngBytes?.length ?? 0), 0);
      assert.ok(deferredReadbackBytes < 512 * 1024 ** 2);
      for (const item of deferred) {
        const { frame, packets, gpuNs, hostState, pngBytes } = item, f = frame.frame;
        const [scene, reactive, controlScene, control, focus, maskBytes] = packets;
        const controlAlpha = Buffer.alloc(N); let masked = 0, moving = 0, reactiveMix = 0, controlMix = 0, protectedChanged = 0, escapedChanged = 0, maximumRgb = 0;
        for (let pixel = 0; pixel < N; pixel++) {
          const at = pixel * 8, velocity2 = decodeHalf(focus.readUInt16LE(at + 4)) ** 2 + decodeHalf(focus.readUInt16LE(at + 6)) ** 2;
          assert.equal(focus.readUInt16LE(at), 0, 'no second post DOF'); moving += velocity2 > .0001;
          const maskValue = maskBytes[pixel * 4]; assert.ok(maskValue === 0 || maskValue === 255); masked += maskValue === 255;
          const originalAlpha = controlScene.readUInt16LE(at + 6); assert.ok(originalAlpha === 0 || originalAlpha === 0x3c00); controlAlpha[pixel] = originalAlpha ? 1 : 0;
          assert.equal(scene.readUInt16LE(at + 6), maskValue ? 0 : originalAlpha);
          for (let c = 0; c < 3; c++) assert.equal(scene.readUInt16LE(at + c * 2), controlScene.readUInt16LE(at + c * 2));
          const changed = priorScene && [0, 1, 2].some(c => Math.abs(decodeHalf(scene.readUInt16LE(at + c * 2)) - decodeHalf(priorScene.readUInt16LE(at + c * 2))) > .01);
          let mixes = [];
          for (const [i, outputBytes] of [[0, reactive], [1, control]]) {
            const alpha = (i === 0 ? scene : controlScene).readUInt16LE(at + 6);
            const eligible = alpha === 0x3c00 && velocity2 <= .0001;
            assert.equal(outputBytes.readUInt16LE(at + 6), eligible ? 0x3c00 : 0);
            const blend = f > 1 && eligible && previous[i].readUInt16LE(at + 6) === 0x3c00;
            let differs = false;
            for (let c = 0; c < 3; c++) {
              const currentWord = scene.readUInt16LE(at + c * 2), actual = outputBytes.readUInt16LE(at + c * 2);
              assert.ok(Number.isFinite(decodeHalf(actual)) && Number.isFinite(decodeHalf(currentWord)));
              maximumRgb = Math.max(maximumRgb, decodeHalf(currentWord));
              if (blend) { const expected = postMixHalfBounds(previous[i].readUInt16LE(at + c * 2), currentWord); assert.ok(actual === expected.lower || actual === expected.upper); }
              else assert.equal(actual, currentWord, 'unaccepted history must not change RGB');
              differs ||= actual !== currentWord;
            }
            mixes.push(differs);
          }
          reactiveMix += mixes[0]; controlMix += mixes[1];
          if (changed && mixes[1] && !mixes[0]) protectedChanged++;
          if (changed && mixes[0]) escapedChanged++;
        }
        assert.ok(maximumRgb > 0 && masked > 0, 'actual illuminated character and reactive support must exist');
        if (f >= 17 && f <= 33 || f >= 41 && f <= 49) assert.ok(moving > 0, 'real consecutive root/pose/camera motion must reach post metadata');
        else assert.equal(moving, 0, 'stationary intervals must not interpret material channels as motion');
        for (const [name, bytes] of [['scene', scene], ['reactive-post', reactive], ['control-post', control], ['focus', focus], ['mask', maskBytes], ['control-alpha', controlAlpha]])
          await raw(`frame${f}-${name}.bin`, bytes);
        if (pngBytes) { const png = new PNG({ width: W, height: H }); png.data.set(pngBytes); await save(`frame${f}.png`, PNG.sync.write(png)); }
        previous[0] = reactive; previous[1] = control; priorScene = scene;
        records.push({ frame: f, poseId: frame.poseId, rootShift: frame.rootShift, cameraPosition: frame.cameraPosition, gpuNs: Number(gpuNs),
          maskPixels: masked, movingPixels: moving, maximumRgb, reactiveHistoryDifferences: reactiveMix, controlHistoryDifferences: controlMix,
          protectedChangedPixels: protectedChanged, escapedChangedPixels: escapedChanged, host: hostState });
        item.packets = null; item.pngBytes = null;
      }
      assert.deepEqual(errors, []);
      await owner.dispose(); await host.dispose();
      return { executionPassed: true, width: W, height: H, frames: 64, records, errors, adapterInfo, ownerAfter: owner.getStatus(), hostAfter: host.getStatus(),
        ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
        scheduling: { analysis: 'after-all-64-GPU-frames', deferredReadbackBytes },
        scope: 'Consecutive actual Lab sharp transport -> split/actual ray motion/reactive resolved output/production post. Main GPU scope excludes negative control, diagnostics, uploads, CPU and ordinary app/UI. Not ordinary game FPS, general visibility acceptance or distinct method policy.' };
    } catch (error) { failure = error; throw error; }
    finally {
      if (ownerFrame === 'encoded') try { owner.discardFrame(); } catch (e) { cleanupErrors.push(e); }
      if (frameTicket && !frameSubmitted) try { frameTicket.discard(); } catch (e) { cleanupErrors.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanupErrors.push(e); }
      if (ownerFrame === 'submitted' && owner?.getStatus().frameOpen) try { owner.afterSubmit(); } catch (e) { cleanupErrors.push(e); }
      try { await owner?.dispose(); } catch (e) { cleanupErrors.push(e); }
      try { await host?.dispose(); } catch (e) { cleanupErrors.push(e); }
      if (scoped) try { await device.popErrorScope(); } catch (e) { cleanupErrors.push(e); }
      for (const r of resources.reverse()) try { r.destroy(); } catch (e) { cleanupErrors.push(e); }
      closing = true; device.destroy(); device.removeEventListener('uncapturederror', listener);
      if (cleanupErrors.length) throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors, 'Lab motion cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins, readbacks }, null, 2), { flag: 'wx' }); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({ executionPassed: r.executionPassed, frames: r.frames }))).catch(e => { console.error(e); process.exitCode = 1; });

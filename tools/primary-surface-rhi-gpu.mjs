import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { loadHeadlessRhiHost } from './helpers/headless-rhi-host.mjs';
import { createHeadlessLocalTextures } from './helpers/headless-local-textures.mjs';
import { createLabCharacterRhiInput } from './helpers/lab-character-rhi-input.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { createOutputHdrCapture } from './helpers/output-hdr-capture.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const difference = (a, b) => {
  let changedPixels = 0, maxChannelDifference = 0;
  for (let i = 0; i < a.length; i += 4) {
    let changed = false;
    for (let k = 0; k < 3; k++) {
      const d = Math.abs(a[i + k] - b[i + k]);
      changed ||= d !== 0; maxChannelDifference = Math.max(maxChannelDifference, d);
    }
    if (changed) changedPixels++;
  }
  return { changedPixels, maxChannelDifference };
};

/** Runnable QA only: real Trace -> primary callback -> lighting -> output ->
 * post/blit. No custom lighting shader, scene activation or performance gate.
 * CLI: node tools/primary-surface-rhi-gpu.mjs ABS_DAWN_INDEX ABS_NEW_OUTPUT ABS_SOURCE_ROOT
 */
export async function run([dawn, output, sourceRoot, samplePolicy = 'sequence', route = 'callback']) {
  assert.ok(['callback', 'owned'].includes(route), 'Explicit primary ownership route');
  assert.ok(['sequence', 'fixed'].includes(samplePolicy), 'Explicit QA sample policy');
  assert.ok([dawn, output, sourceRoot].every(p => typeof p === 'string' && isAbsolute(p)), 'Three absolute paths required');
  const root = await realpath(sourceRoot);
  await mkdir(output);
  const save = (name, data) => writeFile(join(output, name), typeof data === 'string' || Buffer.isBuffer(data)
    ? data : JSON.stringify(data, null, 2), { flag: 'wx' });
  const fixture = await createLabCharacterRhiInput(root), textures = createHeadlessLocalTextures(root);
  const primaryModule = await import(pathToFileURL(join(root, 'rhi/rigid-primary-pass.mjs')).href);
  const { encodePrimarySurfaceBatch } = await import(pathToFileURL(join(root, 'rhi/primary-surface-batch.mjs')).href);
  const api = await import(pathToFileURL(dawn).href);
  Object.assign(globalThis, api.globals);
  const hashes = {};
  for (const path of ['rhi/rigid-primary-pass.mjs', 'rhi/rigid-pro-pass.mjs', 'rhi/primary-surface-batch.mjs',
    'shaders/webgpu/rigid-primary.mjs', 'shaders/webgpu/ray-pro-gbuffer.js', 'rhi/webgpu.js', 'rhi/webgpu-frame-targets.js']) {
    const bytes = await readFile(join(root, path)); hashes[path] = sha(bytes);
    await save('source-' + path.replaceAll('/', '__'), bytes);
  }
  await save('harness.mjs', await readFile(new URL(import.meta.url)));
  return withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter, 'Physical adapter required');
    let raw, device, rhi, primary, display, closing = false, enabled = false, selected = 0;
    let callbackCount = 0, encodedBatches = 0, submittedFrames = 0, failure;
    const errors = [], cleanupErrors = [], events = [], passes = [], owned = [], handles = [];
    const controller = new AbortController();
    const hdrCapture = createOutputHdrCapture({ save });
    const timer = setTimeout(() => {
      errors.push('600 second bounded QA deadline'); controller.abort(); closing = true; raw?.destroy();
    }, 600000);
    const uniformSnapshots = [];
    const report = { schema: 1, passed: false, sourceRoot: root, sourceHashes: hashes, samplePolicy, route,
      scope: 'Full headless lab RHI integration witness only. Reflections off; no character draw, atmosphere, performance, browser or planetary coverage acceptance.' };
    const wrapEncoder = encoder => new Proxy(encoder, { get(e, key) {
      if (key === 'beginComputePass' || key === 'beginRenderPass') return descriptor => {
        passes.push({ frame: submittedFrames, type: key, label: descriptor?.label ?? null });
        return e[key](descriptor);
      };
      const value = e[key]; return typeof value === 'function' ? value.bind(e) : value;
    } });
    const port = { getPreferredCanvasFormat: () => 'rgba8unorm', requestAdapter: async () => ({
      features: adapter.features, limits: adapter.limits, info: adapter.info,
      async requestDevice(descriptor) {
        assert.ok(!raw, 'Exactly one physical RHI device'); raw = await adapter.requestDevice(descriptor);
        raw.addEventListener('uncapturederror', e => errors.push(e.error.message));
        raw.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push('Device lost: ' + info.message); });
        const queue = new Proxy(raw.queue, { get(q, key) {
          if (key === 'copyExternalImageToTexture') return (a, b, c) => textures.copyExternal(q, a, b, c);
          const value = q[key]; return typeof value === 'function' ? value.bind(q) : value;
        } });
        device = new Proxy(raw, { get(d, key) {
          if (key === 'queue') return queue;
          if (key === 'createTexture') return descriptor => { const t = d.createTexture(descriptor); hdrCapture.texture(t); return t; };
          if (key === 'createBindGroup') return descriptor => { const g = d.createBindGroup(descriptor); hdrCapture.group(g, descriptor); return g; };
          if (key === 'createCommandEncoder') return descriptor => hdrCapture.interceptEncoder(wrapEncoder(d.createCommandEncoder(descriptor)));
          const value = d[key]; return typeof value === 'function' ? value.bind(d) : value;
        } });
        return device;
      }
    }) };
    const canvas = { width: 512, height: 320, getContext(kind) {
      assert.equal(kind, 'webgpu');
      return { configure() {
        display?.destroy(); display = device.createTexture({ label: 'primary-surface-final-display',
          size: [512, 320], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
      }, unconfigure() { display?.destroy(); display = null; }, getCurrentTexture() { return display; } };
    } };
    const drawState = fixture.drawState(0), words = new Float32Array(104);
    words.set(drawState.viewProjMatrix); words.set(drawState.modelMatrix, 16);
    // Translation does not affect normals; use an identity normal matrix.
    for (let i = 0; i < 4; i++) words[32 + i * 5] = 1;
    words.set(drawState.viewProjMatrix, 64); words.set(drawState.modelMatrix, 80);
    words.set([512, 320, 0, 0], 96);
    const material = { roughness: .9, reflectivity: .04, emission: 0 };
    const packet = { ...fixture.packet, characterShadowBvh: null };
    const frame = { ...fixture.frame, enableReflections: 0, enableAA: 0, enableShadows: 0,
      playerLightPos: fixture.view.camPos, playerLightDir: fixture.view.camForward,
      playerLightIntensity: 10,
      rasterCharacterPending: false, rasterRigidPending: false };
    const capture = async name => {
      const b = raw.createBuffer({ label: 'primary-display-readback', size: 512 * 320 * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      let mapped = false;
      try {
        const encoder = raw.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture: display }, { buffer: b, bytesPerRow: 2048 }, [512, 320]);
        raw.queue.submit([encoder.finish()]); await b.mapAsync(GPUMapMode.READ); mapped = true;
        const bytes = Buffer.from(new Uint8Array(b.getMappedRange()));
        b.unmap(); mapped = false;
        await save(name + '.rgba', bytes); await save(name + '.png', PNG.sync.write({ width: 512, height: 320, data: bytes }));
        return bytes;
      } finally { if (mapped) b.unmap(); b.destroy(); }
    };
    try {
      const host = await loadHeadlessRhiHost({ gpu: port, sourceRoot: root,
        ...(samplePolicy === 'fixed' ? { beforeRendererLoad(window) {
          assert.equal(typeof window.EngineWebGPUUniforms.nextStochasticSampleTick, 'function');
          window.EngineWebGPUUniforms = { ...window.EngineWebGPUUniforms, nextStochasticSampleTick: () => 1 };
        } } : {}),
        globals: { ...api.globals, fetch: textures.fetch, createImageBitmap: textures.createImageBitmap,
          location: { search: '', hostname: 'localhost' }, Blob, Response } });
      await save('renderer-sources.json', host.provenance);
      rhi = await host.create(canvas, { maxSpheres: 32, primaryTransmission: false, primaryWater: false,
        worldGeometry: false, orbitalGeometry: false, globalRelief: false, cloudTransport: false,
        progressiveCore: false, layeredDof: false, initialSpecular: false, initialGlossy: false, initialIndirect: false,
        signal: controller.signal,
        labTextureURLs: { floor: 'assets/lab/floor_smoked_oak.png', wall: 'assets/lab/wall_plaster.jpg' },
        primarySurfaceEncoder: route === 'owned' ? null : function(inputs) {
          callbackCount++;
          if (!enabled) return;
          assert.ok(primary && handles.length === 2, 'Prepared primary producer required');
          assert.ok(inputs.sceneHitView && inputs.depthView, 'RHI must supply immutable scene hit and hardware depth');
          primary.beginFrame();
          encodePrimarySurfaceBatch(primary, [{ mesh: handles[selected], frame: words, material }], inputs);
          encodedBatches++;
        },
        async onStage(label, work) {
          events.push({ label, hostMs: performance.now() });
          await writeFile(join(output, 'progress.json'), JSON.stringify({ label, errors }));
          return work?.();
        }
      });
      rhi.resize(512, 320, 512, 320);
      assert.equal(rhi.getCoreCompilationStatus().state, 'ready', 'No preview/core-pending capture');
      await rhi.ensureReflectionPasses({ skipGlossy: true, skipIndirect: true, skipSpecular: true });
      assert.equal(rhi.getReflectionCompilationStatus().atmosphereReady, true, 'Stable final transport graph required');
      if(route === 'callback')primary = await primaryModule.createRigidPrimaryPass(device);
      const v = fixture.view, xyz = p => [p.x, p.y, p.z], center = xyz(v.camPos).map((x, k) => x + xyz(v.camForward)[k] * 1.5);
      const positions = Float32Array.from([[-.45,-.35],[.45,-.35],[.45,.35],[-.45,.35]].flatMap(([x,y]) =>
        center.map((c,k) => c + x * xyz(v.camRight)[k] + y * xyz(v.camUp)[k])));
      const mesh = { positions, normals: Float32Array.from(Array(4).fill(0).flatMap(() => xyz(v.camForward).map(x => -x))),
        uvs: new Float32Array([0,0,1,0,1,1,0,1]), indices: new Uint32Array([0,2,1,0,3,2]) };
      const sampler = raw.createSampler({ minFilter: 'nearest', magFilter: 'nearest' });
      if(route === 'owned'){
        for(const colorURL of ['assets/lab/floor_smoked_oak.png','assets/lab/wall_plaster.jpg'])
          handles.push(await rhi.uploadPrimaryMesh(mesh,{colorURL}));
      }
      for (const color of route === 'owned' ? [] : [[220,35,25,255], [25,210,55,255]]) {
        const texture = raw.createTexture({ size: [1,1], format: 'rgba8unorm-srgb',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        owned.push(texture); raw.queue.writeTexture({ texture }, new Uint8Array(color), { bytesPerRow: 4 }, [1,1]);
        handles.push(primary.upload(mesh, texture.createView(), sampler));
      }
      await save('fixture.json', { input: fixture.metadata, view: fixture.view, frame, rigidFrame: Array.from(words),
        mesh: Object.fromEntries(Object.entries(mesh).map(([k,a]) => [k,Array.from(a)])), material });
      const images = [];
      for (const state of [{ name: 'disabled', enabled: false, selected: 0 },
        { name: 'red', enabled: true, selected: 0 }, { name: 'green', enabled: true, selected: 1 },
        { name: 'disabled-repeat', enabled: false, selected: 0 },
        { name: 'red-dark', enabled: true, selected: 0, playerLightIntensity: 0 }]) {
        enabled = state.enabled; selected = state.selected;
        for (let i = 0; i < 2; i++) {
          hdrCapture.beginFrame();
          try { rhi.beginFrame({ ...frame, playerLightIntensity: state.playerLightIntensity ?? frame.playerLightIntensity }, packet); rhi.setScene(packet);
            rhi.drawView(fixture.view,route === 'owned'?{primarySurfaces:enabled?[{mesh:handles[selected],frame:words,material}]:[]}:undefined);
            rhi.finishView(); rhi.endFrame(); submittedFrames++;
          } catch (error) { rhi.abortFrame?.(); throw error; }
          await rhi.waitForGpu();
          uniformSnapshots.push(rhi.getEncodedViewUniforms());
        }
        images.push(await capture(state.name));
        await hdrCapture.capture(raw, state.name);
      }
      const witnesses = { red: difference(images[0], images[1]), green: difference(images[0], images[2]),
        material: difference(images[1], images[2]), repeat: difference(images[0], images[3]) };
      Object.assign(report, { witnesses, callbackCount, encodedBatches, submittedFrames });
      assert.equal(callbackCount, route === 'owned'?0:10); assert.equal(encodedBatches, route === 'owned'?0:6);
      for (const key of ['red', 'green', 'material']) assert.ok(witnesses[key].changedPixels > 100, 'Nontrivial full-display ' + key + ' witness');
      let lit = 0, dark = 0;
      for (let y = 100; y < 220; y++) for (let x = 180; x < 330; x++) {
        const p = (y * 512 + x) * 4;
        for (let k = 0; k < 3; k++) { lit += images[1][p + k]; dark += images[4][p + k]; }
      }
      assert.ok(dark < lit, 'Primary material must respond to ordinary scene light');
      witnesses.lighting = { litChannelSum: lit, darkChannelSum: dark };
      assert.equal(witnesses.repeat.changedPixels, 0, 'Disabled repeat must reproduce baseline');
      assert.equal(errors.length, 0, errors.join('\n'));
      Object.assign(report, { passed: true, adapter: adapter.info, callbackCount, encodedBatches, submittedFrames,
        witnesses, images: images.map(bytes => ({ bytes: bytes.length, sha256: sha(bytes) })),
        readiness: { core: rhi.getCoreCompilationStatus(), reflection: rhi.getReflectionCompilationStatus() },
        limitation: 'Final-display differences witness callback/material routing, not independent BRDF correctness or GPU performance.' });
    } catch (error) { failure = error; report.error = { message: error.message, stack: error.stack }; }
    finally {
      const attempt = async work => { try { await work(); } catch (e) { cleanupErrors.push(e.message); } };
      let fenced = false;
      await attempt(async () => { if (raw) { await raw.queue.onSubmittedWorkDone(); fenced = true; } });
      if (raw && !fenced) { closing = true; await attempt(() => raw.destroy()); await attempt(() => raw.lost); }
      // RHI disposal releases its session and can intentionally destroy device.
      closing = true;
      await attempt(() => primary?.dispose());
      for (const resource of owned) await attempt(() => resource.destroy());
      await attempt(() => rhi?.dispose());
      await attempt(() => display?.destroy());
      closing = true; await attempt(() => raw?.destroy());
      clearTimeout(timer);
      Object.assign(report, { errors, cleanupErrors, events, passes, uniformSnapshots, assets: textures.snapshot() });
      if (errors.length || cleanupErrors.length) report.passed = false;
      await save('report.json', report);
    }
    if (failure) throw failure;
    assert.ok(report.passed, 'QA errors or cleanup failures');
    return report;
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({ passed: r.passed, witnesses: r.witnesses })))
    .catch(error => { console.error(error); process.exitCode = 1; });

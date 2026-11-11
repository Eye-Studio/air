import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { setImmediate as tick } from 'node:timers/promises';
import { PNG } from 'pngjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';
import { loadHeadlessRhiHost } from './helpers/headless-rhi-host.mjs';
import { createHeadlessLocalTextures } from './helpers/headless-local-textures.mjs';
import { createRetainedPairLeaseHost } from './helpers/retained-pair-lease.mjs';
import { createRetainedResourceBudget } from './helpers/retained-resource-budget.mjs';
import { createLabCharacterRhiInput } from './helpers/lab-character-rhi-input.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const sequence = ['reference', 'candidate', 'candidate', 'reference', 'reference', 'candidate'];
const cases = [3, 0, 2, 2.5].flatMap(mode => [0, 1].map(pose => ({ mode, pose })));

async function run(dawn, output, root) {
  await mkdir(output); const pins = {};
  const save = async (name, value) => {
    const data = typeof value === 'string' ? Buffer.from(value) : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(JSON.stringify(value, null, 2) + '\n');
    await writeFile(join(output, name), data, { flag: 'wx' }); pins[name] = { bytes: data.length, sha256: sha(data) };
  };
  const fixture = await createLabCharacterRhiInput(root), textures = createHeadlessLocalTextures(root);
  const drawStates = fixture.poses.map((_, index) => fixture.drawState(index));
  await save('input-metadata.json', fixture.metadata); await save('frame.json', fixture.frame); await save('view.json', fixture.view);
  for (const path of ['tools/lab-character-specular-rhi-gpu.mjs', 'tools/helpers/lab-character-rhi-input.mjs',
    'tools/helpers/headless-local-textures.mjs', 'tools/helpers/character-visibility-reference.mjs'])
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const budget = createRetainedResourceBudget({ limitBytes: 2 * 1024 ** 3 });
    const errors = [], warnings = [], events = [], owners = [], samples = [], cohorts = [];
    const moduleHashes = new Set(), modules = [], moduleWrites = [];
    const counts = { buffers: 0, textures: 0, externalUploads: 0 };
    let rawDevice, device, descriptor, lease, cache, host, closing = false, failure;
    let physicalRequests = 0, borrowedReturns = 0, submitted = 0, activeFlags = null;
    const port = { getPreferredCanvasFormat: () => 'rgba8unorm', async requestAdapter() {
      return { features: adapter.features, limits: adapter.limits, info: adapter.info, async requestDevice(desc) {
        assert.equal(desc.requiredLimits?.maxStorageBuffersPerShaderStage ?? 8, 8);
        if (device) { assert.equal(JSON.stringify(desc), descriptor); borrowedReturns++; return device; }
        descriptor = JSON.stringify(desc); physicalRequests++; rawDevice = await adapter.requestDevice(desc);
        rawDevice.addEventListener('uncapturederror', e => errors.push(e.error.message));
        rawDevice.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
        const queue = new Proxy(rawDevice.queue, { get(q, key) {
          if (key === 'copyExternalImageToTexture') return (source, destination, size) => {
            counts.externalUploads++; textures.copyExternal(q, source, destination, size);
          };
          const value = q[key]; return typeof value === 'function' ? value.bind(q) : value;
        } });
        device = new Proxy(rawDevice, { get(d, key) {
          if (key === 'queue') return queue;
          if (key === 'createShaderModule') return desc => {
            const hash = sha(desc.code);
            if (!moduleHashes.has(hash)) {
              moduleHashes.add(hash); const name = 'module-' + hash + '.wgsl';
              modules.push({ name, sha256: hash }); moduleWrites.push(save(name, desc.code));
            }
            return d.createShaderModule(desc);
          };
          if (key === 'createTexture' || key === 'createBuffer') return desc => {
            counts[key === 'createTexture' ? 'textures' : 'buffers']++;
            // Readback is outside timed frames; no extra shader or query is injected.
            const actual = key === 'createBuffer' && desc.label === 'specular-query-flags'
              ? { ...desc, usage: desc.usage | GPUBufferUsage.COPY_SRC } : desc;
            const resource = budget.create(value => d[key](value), key === 'createTexture' ? 'texture' : 'buffer', actual);
            if (key === 'createBuffer' && desc.label === 'specular-query-flags') activeFlags = resource;
            return resource;
          };
          const value = d[key]; return typeof value === 'function' ? value.bind(d) : value;
        } }); return device;
      } };
    } };
    function canvas(name) {
      let texture;
      return { width: 1024, height: 640, texture: () => texture, getContext(kind) {
        assert.equal(kind, 'webgpu'); return {
          configure() { texture?.destroy(); texture = device.createTexture({ label: 'lab-display-' + name,
            size: [1024, 640], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }); },
          unconfigure() { texture?.destroy(); texture = null; }, getCurrentTexture() { return texture; },
        };
      } };
    }
    const awaitSamples = async () => {
      const deadline = performance.now() + 2000;
      while (samples.length < submitted && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1));
      assert.equal(samples.length, submitted);
    };
    async function draw(owner, { mode = 3, pose = 0, actor = true, shadow = true, view = fixture.view } = {}) {
      const frame = { ...fixture.frame, shadowMethod: mode, renderWidth: view.resolutionWidth, renderHeight: view.resolutionHeight };
      const packet = { ...fixture.packet, characterShadowBvh: shadow ? fixture.poses[pose].packet : null };
      const before = { ...counts }, start = performance.now();
      try {
        owner.rhi.beginFrame(frame); owner.rhi.setScene(packet); owner.rhi.drawView(view);
        if (actor) owner.rhi.drawCharacter(drawStates[pose], { x: 0, y: 0, width: view.width, height: view.height }, fixture.lighting, null, null, view);
        owner.rhi.finishView(); owner.rhi.endFrame(); submitted++;
      } catch (error) { owner.rhi.abortFrame?.(); throw error; }
      const submitMs = performance.now() - start; await owner.rhi.waitForGpu(); await tick(); await awaitSamples();
      return { submitMs, counters: Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, value - before[key]])) };
    }
    async function capture(owner, name) {
      const read = device.createBuffer({ label: 'lab-image-readback', size: 1024 * 640 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      try {
        const encoder = device.createCommandEncoder(); encoder.copyTextureToBuffer({ texture: owner.canvas.texture() }, { buffer: read, bytesPerRow: 4096 }, [1024, 640]);
        device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ); let data;
        try { data = Buffer.from(new Uint8Array(read.getMappedRange())); } finally { read.unmap(); }
        await save(name + '.rgba', data); await save(name + '.png', PNG.sync.write({ width: 1024, height: 640, data })); return data;
      } finally { read.destroy(); }
    }
    try {
      host = await loadHeadlessRhiHost({ gpu: port, sourceRoot: root, globals: { ...api.globals, ...textures,
        console: { ...console, warn(...args) { warnings.push(args.map(String).join(' ')); } },
        performance, URLSearchParams, AbortController, URL, Blob, Response, setTimeout, clearTimeout,
        location: { search: '?framePerf=1&gpuPassPerf=1', hostname: 'localhost' } } });
      host.window.EngineFramePerf = { setGpuTimingCapability() {}, noteGpuSample(value) { samples.push(value); } };
      cache = host.window.EngineWebGPUPipelineCache.create();
      lease = createRetainedPairLeaseHost({ factory: host.window.EngineWebGPUDeviceSession, cache });
      host.window.EngineWebGPUDeviceSession = lease;
      await save('renderer-sources.json', host.provenance);
      for (const name of ['reference', 'candidate']) {
        lease.select(name); const surface = canvas(name);
        const rhi = await host.create(surface, { maxSpheres: 32, primaryTransmission: false, primaryWater: false,
          worldGeometry: false, orbitalGeometry: false, globalRelief: false, cloudTransport: false,
          specularLocalShadowQueries: name === 'candidate', specularShadowBatch: name === 'candidate',
          initialSpecular: true, initialGlossy: false, initialIndirect: false,
          labTextureURLs: { floor: 'assets/lab/floor_smoked_oak.png', wall: 'assets/lab/wall_plaster.jpg' },
          async onStage(label, work) { events.push({ owner: name, label, ms: performance.now() });
            await writeFile(join(output, 'progress.json'), JSON.stringify({ phase: 'preparation', owner: name, label, errors, warnings })); return work?.(); } });
        const owner = { name, rhi, canvas: surface }; owners.push(owner);
        rhi.resize(1024, 640, 512, 320);
        await rhi.ensureReflectionPasses({ skipGlossy: true, skipIndirect: true, skipSpecular: false });
        await rhi.uploadCharacterMesh(fixture.mesh);
        owner.ready = { core: rhi.getCoreCompilationStatus(), reflection: rhi.getReflectionCompilationStatus(), timing: rhi.getFrameGpuTimingStatus() };
        assert.equal(owner.ready.core.state, 'ready'); assert.equal(owner.ready.reflection.base, 'ready'); assert.equal(owner.ready.timing.available, true);
      }
      lease.assertSharedDevice(); assert.equal(physicalRequests, 1); assert.equal(borrowedReturns, 1);
      await Promise.all(moduleWrites);
      assert.equal(cache.snapshot(device).pending, 0); assert.deepEqual(warnings, []);
      await draw(owners[0]); const on = await capture(owners[0], 'actor-on');
      await draw(owners[0], { actor: false }); const off = await capture(owners[0], 'actor-off');
      await draw(owners[0], { shadow: false }); const noShadow = await capture(owners[0], 'shadow-off');
      const difference = (a, b) => { let count = 0; for (let p = 0; p < a.length; p += 4)
        if (a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2]) count++; return count; };
      const witness = { actorPixels: difference(on, off), shadowPixels: difference(on, noShadow) };
      assert.ok(witness.actorPixels > 100); assert.ok(witness.shadowPixels > 0);
      await draw(owners[1]); await Promise.all(moduleWrites);
      assert.equal(cache.snapshot(device).pending,0,'Finish candidate warmup before paired timing');
      for (const [index, name] of sequence.entries()) {
        const owner = owners.find(o => o.name === name), states = [];
        for (const [stateIndex, setting] of cases.entries()) {
          const start = samples.length, cpu = [];
          for (let frame = 0; frame < 40; frame++) { const timing = await draw(owner, setting); if (frame >= 12) cpu.push(timing); }
          const image = `cohort${index}-state${stateIndex}`; await capture(owner, image);
          states.push({ ...setting, stateIndex, gpu: samples.slice(start), cpu, uniforms: owner.rhi.getEncodedViewUniforms(), image });
        }
        cohorts.push({ index, owner: name, ready: owner.ready, states });
        await save('cohort-' + index + '.json', cohorts.at(-1));
        await writeFile(join(output, 'progress.json'), JSON.stringify({ phase: 'measuring', cohorts: cohorts.length, errors, warnings }));
      }
      // A tile arena contains only its last tile, not a full-frame atlas. Use one
      // separate single-tile frame for the positive witness, never the timings.
      const candidate = owners.find(owner => owner.name === 'candidate');
      candidate.rhi.resize(1024, 640, 256, 160);
      const singleTileView = { ...fixture.view, width: 256, height: 160, resolutionWidth: 256, resolutionHeight: 160 };
      await draw(candidate, { view: singleTileView }); await capture(candidate, 'one-tile-witness');
      assert.ok(activeFlags, 'Real candidate auxiliary arena must exist');
      const read = device.createBuffer({ label: 'lab-flag-readback', size: activeFlags.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      try {
        const encoder = device.createCommandEncoder(); encoder.copyBufferToBuffer(activeFlags, 0, read, 0, activeFlags.size);
        device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ); let data;
        try { data = Buffer.from(new Uint8Array(read.getMappedRange())); } finally { read.unmap(); }
        let positive = 0; for (let at = 0; at < data.length; at += 4) if (data.readFloatLE(at) > .5) positive++;
        await save('candidate-one-tile-flags.bin', data);
        witness.oneTile = { view: singleTileView, positiveFlags: positive, arenaBytes: data.length, timed: false };
        assert.ok(positive > 0, 'Single-tile full-RHI analytic character occlusion must be present');
      } finally { read.destroy(); }
      await save('report.json', { schema: 1, diagnosticOnly: true, sequence, cases, cohorts, witness, events, errors, warnings,
        modules, specularQueryContract:host.window.EngineSpecularShadowBatchBuilder.getResourceContract(),
        device: { physicalRequests, borrowedReturns, storageBuffers: rawDevice.limits.maxStorageBuffersPerShaderStage },
        cache: cache.snapshot(device), lease: lease.snapshot(), budget: budget.snapshot(), assets: textures.snapshot(),
        flagReadbackUsage: 'COPY_SRC added to candidate arena only; no readback dispatch inside timed frames',
        scope: 'Frozen full Pro RHI, actual lab assets and full raster/BVH astronaut; no browser RAF, gameplay skinning/lifecycle, native or Rocket3FPS acceptance.' });
      assert.deepEqual(errors, []); assert.deepEqual(warnings, []);
    } catch (error) { failure = error; }
    finally {
      closing = true; const failures = [];
      for (const owner of owners.reverse()) { try { await owner.rhi.dispose(); } catch (error) { failures.push(String(error)); } }
      await save('cleanup.json', { failures, lease: lease?.snapshot(), budget: budget.snapshot(), errors, warnings });
      if (budget.snapshot().liveBytes !== 0 && !failure) failure = Error('Owned RHI resources remain live after disposal');
      rawDevice?.destroy();
      if (failures.length && !failure) failure = Error(failures.join('\n'));
      await save('final.json', { passed: !failure && !errors.length && !warnings.length,
        failure: failure ? String(failure.stack) : null, errors, warnings, events });
    }
    if (failure) throw failure; assert.deepEqual(errors, []); assert.deepEqual(warnings, []);
  });
  await save('manifest.json', { schema: 1, pins });
}

const [dawn, destination, root, child] = process.argv.slice(2);
if (child === 'child') await run(resolve(dawn), resolve(destination), resolve(root));
else {
  assert.ok(dawn && destination && root); const output = resolve(destination); await mkdir(output); const logs = { stdout: [], stderr: [] };
  const result = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), join(output, 'probe'), resolve(root), 'child'],
    { deadlineMs: 600000, onOutput(name, data) { logs[name].push(data); } });
  for (const [name, parts] of Object.entries(logs)) await writeFile(join(output, name + '.log'), Buffer.concat(parts));
  await writeFile(join(output, 'owner.json'), JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result)); if (!result.passed) process.exitCode = 1;
}

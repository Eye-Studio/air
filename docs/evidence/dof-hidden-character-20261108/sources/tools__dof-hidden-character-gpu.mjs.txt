import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { loadOpticalLabMotionFrames } from './helpers/optical-lab-motion-frames.mjs';
import { createOpticalLabMotionHost } from './helpers/optical-lab-motion-host.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { withCharacterBackgroundPrimary } from '../shaders/webgpu/character-background-primary.mjs';
import { planCharacterBackground } from '../engine/render/character-background-plan.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 512, H = 320, N = W * H;
const sha = b => createHash('sha256').update(b).digest('hex');
const DEMAND = `@group(0) @binding(0) var material:texture_2d<f32>;
@group(0) @binding(1) var demandOut:texture_storage_2d<r32uint,write>;
var<workgroup> selected:atomic<u32>;
@compute @workgroup_size(8,8) fn demandMain(@builtin(global_invocation_id) gid:vec3u,@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) local:u32){
 if(any(group.xy>=textureDimensions(demandOut))){return;}
 if(local==0u){atomicStore(&selected,0u);} workgroupBarrier();
 if(all(gid.xy<textureDimensions(material))){
  let flags=textureLoad(material,vec2i(gid.xy),0).b;
  if(!(flags>=0.0)||!(flags<=65504.0)){atomicOr(&selected,1u);}
  else if((u32(flags+.01)&2u)!=0u){atomicOr(&selected,1u);}
 } workgroupBarrier();
 if(local==0u){textureStore(demandOut,vec2i(group.xy),vec4u(atomicLoad(&selected),0u,0u,0u));}
}`;

export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  await save('tool-source.mjs.txt', await readFile(new URL(import.meta.url)));
  for (const path of ['shaders/webgpu/character-background-primary.mjs', 'engine/render/character-background-plan.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const fixture = await loadOpticalLabMotionFrames(), api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const adapterInfo = Object.fromEntries(['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter'].map(k => [k, adapter.info[k]]));
    const owned = [], own = r => (owned.push(r), r), errors = [], cleanup = [];
    let host, background, ticket, submitted = false, closing = false, scoped = true, failure;
    const onError = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    device.pushErrorScope('validation');
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const buffer = (value, usage) => { const b = own(device.createBuffer({ size: typeof value === 'number' ? value : value.byteLength, usage }));
      if (typeof value !== 'number') device.queue.writeBuffer(b, 0, value); return b; };
    const map = async b => { await b.mapAsync(GPUMapMode.READ); try { return Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); } };
    try {
      host = await createOpticalLabMotionHost({ device, save, indices: fixture.indices, vertexCount: 65691 });
      const { h, params } = host, bg = withCharacterBackgroundPrimary(h);
      const graph = createApertureTransportGraph({ h: bg, params, features: { reflections: true, glossy: true } });
      const normalGraph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
      for (let i = 0; i < graph.roles.length; i++) assert.deepEqual(graph.roles[i].graph.files, normalGraph.roles[i].graph.files, 'shading must remain unchanged');
      background = createWebGPUApertureTransport({ device, h: bg, params, sceneLayout: host.sceneLayout,
        features: { reflections: true, glossy: true }, capacity: [128, 128], bindingCache: true,
        saveSource: (name, code) => save('background-' + name + '.wgsl', code) });
      await background.prepare({ enabled: true });
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture);
      const colors = Object.fromEntries(['lit', 'scratch', 'temp'].map(k => [k, texture('rgba16float')]));
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }));
      const dense = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dense }, new Uint32Array(N / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, sequence = buffer(16, ub), fullTile = buffer(new Uint32Array([0, 0, W, H]), ub);
      const tiles = []; for (let y = 0; y < H; y += 128) for (let x = 0; x < W; x += 128) {
        const tile = [x, y, Math.min(128, W - x), Math.min(128, H - y)]; tiles.push({ tile, tileBuffer: buffer(new Uint32Array(tile), ub) });
      }
      await save('demand.wgsl', DEMAND); await save('control-primary.wgsl', normalGraph.centerPrimary);
      const compile = async (code, entryPoint, layout = 'auto') => {
        const module = device.createShaderModule({ code });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error').map(m => m.message), []);
        return device.createComputePipelineAsync({ layout, compute: { module, entryPoint } });
      };
      const demandPipeline = await compile(DEMAND, 'demandMain');
      const p1 = device.createBindGroupLayout({ entries: primary.map((t, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        storageTexture: { access: 'write-only', format: t.format } })) });
      const p2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] });
      const p3 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }] });
      const controlPrimary = await compile(normalGraph.centerPrimary, 'apertureVisibilityMain', device.createPipelineLayout({ bindGroupLayouts: [host.sceneLayout, p1, p2, p3] }));
      const group = (layout, entries) => device.createBindGroup({ layout, entries });
      const primaryGroup = group(p1, primary.map((t, binding) => ({ binding, resource: t.createView() })));
      const opticalGroup = group(p2, [{ binding: 0, resource: { buffer: sequence } }, { binding: 1, resource: dense.createView() }]);
      const tileGroup = group(p3, [{ binding: 0, resource: { buffer: fullTile } }]);
      const readColor = buffer(N * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ), readDepth = buffer(N * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const readMaterial = buffer(N * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ), readMask = buffer(N / 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const query = own(device.createQuerySet({ type: 'timestamp', count: 24 }));
      const queryResolve = buffer(12 * 256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC), queryRead = buffer(12 * 256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const displayTexture = texture('rgba8unorm'), pngRead = buffer(N * 4, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const transfer = h.builder.functionRange(h.ray.createRayFinishToneWGSL(), 'displayTransfer').text;
      const displayCode = `@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var outputImage:texture_storage_2d<rgba8unorm,write>;
${transfer}
@compute @workgroup_size(8,8) fn displayMain(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(outputImage))){return;}
textureStore(outputImage,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));}`;
      await save('display.wgsl', displayCode); const displayPipeline = await compile(displayCode, 'displayMain');
      const displayGroup = group(displayPipeline.getBindGroupLayout(0), [{ binding: 0, resource: colors[graph.output].createView() }, { binding: 1, resource: displayTexture.createView() }]);
      const setupError = await device.popErrorScope(); scoped = false; assert.equal(setupError, null, setupError?.message);
      const records = [];
      const witness = fixture.frames[63], witnessUniform = Buffer.from(witness.uniform), pitch = 20 * Math.PI / 180;
      for (const [word, values] of [[72, [0, -Math.sin(pitch), Math.cos(pitch)]], [80, [0, Math.cos(pitch), Math.sin(pitch)]]])
        values.forEach((v, i) => witnessUniform.writeFloatLE(v, (word + i) * 4));
      const frames = [...fixture.frames.filter(x => [16, 32, 48].includes(x.frame)), { ...witness, uniform: witnessUniform, cameraCase: 'downward-shadow-witness' }];
      for (const frame of frames) {
        const f = frame.frame, policy = planCharacterBackground({ bvh: frame.buildBvh(), uniform: frame.uniform }); assert.equal(policy.admitted, true);
        device.pushErrorScope('validation'); scoped = true;
        const e = device.createCommandEncoder(); submitted = false; ticket = host.encodeFrame({ encoder: e, frame });
        const main = ticket;
        const pg = group(demandPipeline.getBindGroupLayout(0), [{ binding: 0, resource: main.primary[2].createView() }, { binding: 1, resource: demand.createView() }]);
        const pass = e.beginComputePass(); pass.setPipeline(demandPipeline); pass.setBindGroup(0, pg); pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
        e.copyTextureToBuffer({ texture: demand }, { buffer: readMask, bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
        e.copyTextureToBuffer({ texture: main.primary[0] }, { buffer: readDepth, bytesPerRow: W * 16 }, [W, H]);
        e.copyTextureToBuffer({ texture: main.primary[2] }, { buffer: readMaterial, bytesPerRow: W * 8 }, [W, H]);
        device.queue.submit([e.finish()]); submitted = true; await ticket.afterSubmit(); ticket = null;
        const mask = await map(readMask), mainDepth = await map(readDepth), mainMaterial = await map(readMaterial);
        let demanded = 0, characters = 0;
        for (let t = 0; t < N / 64; t++) { const value = mask.readUInt32LE(t * 4); assert.ok(value === 0 || value === 1); demanded += value; }
        for (let p = 0; p < N; p++) characters += (Math.round(decodeHalf(mainMaterial.readUInt16LE(p * 8 + 4))) & 2) !== 0;
        assert.ok(demanded > 0 && demanded < N / 64 && characters > 0);
        await save(`frame${f}-demand.bin`, mask); await save(`frame${f}-main-depth.bin`, mainDepth); await save(`frame${f}-main-material.bin`, mainMaterial); await save(`frame${f}-uniform.bin`, frame.uniform);
        device.queue.writeBuffer(sequence, 0, packAperturePixelFrame({ sampleIndex: f - 1, count: 64, seed: 0, enabled: true }));
        const clearAndShade = (encoder, sceneGroup, selectedDemand) => {
          main.primary.forEach((t, i) => encoder.copyTextureToTexture({ texture: t }, { texture: primary[i] }, [W, H]));
          encoder.copyTextureToTexture({ texture: main.raw }, { texture: colors[graph.output] }, [W, H]);
          const input = { encoder, sceneGroup, primary, colors, demand: selectedDemand, sequenceBuffer: sequence,
            center: true, primaryOwner: 'ray-aperture', lateRaster: false };
          const primaryTicket = background.encodePrimary({ ...input, tileBuffer: fullTile });
          let color; for (const work of tiles) color = background.encodeSample({ ...input, ...work, primaryTicket }); return color;
        };
        const cohorts = [];
        for (const label of ['sparse-before', 'dense', 'sparse-after']) {
          const encoder = device.createCommandEncoder();
          for (let repeat = 0; repeat < 12; repeat++) {
            let p = encoder.beginComputePass({ timestampWrites: { querySet: query, beginningOfPassWriteIndex: repeat * 2 } }); p.end();
            clearAndShade(encoder, main.sceneGroup, label === 'dense' ? dense : demand);
            p = encoder.beginComputePass({ timestampWrites: { querySet: query, endOfPassWriteIndex: repeat * 2 + 1 } }); p.end();
          }
          encoder.resolveQuerySet(query, 0, 24, queryResolve, 0); encoder.copyBufferToBuffer(queryResolve, 0, queryRead, 0, 24 * 8);
          encoder.copyTextureToBuffer({ texture: colors[graph.output] }, { buffer: readColor, bytesPerRow: W * 8 }, [W, H]);
          encoder.copyTextureToBuffer({ texture: primary[0] }, { buffer: readDepth, bytesPerRow: W * 16 }, [W, H]);
          encoder.copyTextureToBuffer({ texture: primary[2] }, { buffer: readMaterial, bytesPerRow: W * 8 }, [W, H]);
          let p = encoder.beginComputePass(); p.setPipeline(displayPipeline); p.setBindGroup(0, displayGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end();
          encoder.copyTextureToBuffer({ texture: displayTexture }, { buffer: pngRead, bytesPerRow: W * 4 }, [W, H]);
          device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
          const color = await map(readColor), depth = await map(readDepth), material = await map(readMaterial), times = (await map(queryRead)).subarray(0, 24 * 8);
          const values = []; for (let i = 0; i < 12; i++) { const d = times.readBigUInt64LE(i * 16 + 8) - times.readBigUInt64LE(i * 16); assert.ok(d > 0n && d < 120000000000n); values.push(Number(d) / 1e6); }
          await save(`frame${f}-${label}-color.bin`, color); await save(`frame${f}-${label}-depth.bin`, depth); await save(`frame${f}-${label}-material.bin`, material); await save(`frame${f}-${label}-times.bin`, times);
          const png = new PNG({ width: W, height: H }); png.data.set(await map(pngRead)); await save(`frame${f}-${label}.png`, PNG.sync.write(png));
          cohorts.push({ label, color, depth, material, milliseconds: values });
        }
        for (const c of cohorts.slice(1)) for (const key of ['color', 'depth', 'material']) assert.deepEqual(c[key], cohorts[0][key], `${key}: sparse/dense must be exact`);
        const wrong = Buffer.from(frame.uniform); for (const i of [83, 87, 88, 98, 99]) wrong.writeFloatLE(0, i * 4);
        const wrongUniform = buffer(wrong, ub); await save(`frame${f}-wrong-uniform.bin`, wrong);
        const entries = new Map(main.sceneEntries); entries.set(0, { buffer: wrongUniform });
        const wrongGroup = group(host.sceneLayout, [...entries].map(([binding, resource]) => ({ binding, resource })));
        let encoder = device.createCommandEncoder(); clearAndShade(encoder, wrongGroup, dense);
        encoder.copyTextureToBuffer({ texture: colors[graph.output] }, { buffer: readColor, bytesPerRow: W * 8 }, [W, H]);
        encoder.copyTextureToBuffer({ texture: primary[0] }, { buffer: readDepth, bytesPerRow: W * 16 }, [W, H]);
        device.queue.submit([encoder.finish()]); const wrongColor = await map(readColor), wrongDepth = await map(readDepth);
        assert.deepEqual(wrongDepth, cohorts[0].depth, 'lighting control cannot change background geometry');
        await save(`frame${f}-wrong-color.bin`, wrongColor);
        const primaryOnlyUniform = Buffer.from(frame.uniform); primaryOnlyUniform.writeFloatLE(0, 83 * 4);
        await save(`frame${f}-primary-only-uniform.bin`, primaryOnlyUniform);
        const primaryOnlyEntries = new Map(main.sceneEntries); primaryOnlyEntries.set(0, { buffer: buffer(primaryOnlyUniform, ub) });
        const primaryOnlyGroup = group(host.sceneLayout, [...primaryOnlyEntries].map(([binding, resource]) => ({ binding, resource })));
        encoder = device.createCommandEncoder();
        const p = encoder.beginComputePass(); p.setPipeline(controlPrimary); p.setBindGroup(0, primaryOnlyGroup); p.setBindGroup(1, primaryGroup); p.setBindGroup(2, opticalGroup); p.setBindGroup(3, tileGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end();
        encoder.copyTextureToBuffer({ texture: primary[0] }, { buffer: readDepth, bytesPerRow: W * 16 }, [W, H]);
        device.queue.submit([encoder.finish()]); assert.deepEqual(await map(readDepth), cohorts[0].depth, 'independent uniform primary-hide control');
        const validation = await device.popErrorScope(); scoped = false; assert.equal(validation, null, validation?.message);
        let changedVisibility = 0, lightingWitnesses = 0;
        for (let pixel = 0; pixel < N; pixel++) {
          const at = pixel * 8, isCharacter = (Math.round(decodeHalf(mainMaterial.readUInt16LE(at + 4))) & 2) !== 0;
          assert.equal(Math.round(decodeHalf(cohorts[0].material.readUInt16LE(at + 4))) & 2, 0);
          const before = mainDepth.readFloatLE(pixel * 16 + 12), after = cohorts[0].depth.readFloatLE(pixel * 16 + 12);
          assert.ok(after > 0 && Number.isFinite(after));
          if (isCharacter) { assert.ok(after > before, 'background surface must lie behind the actual occluder'); changedVisibility++; }
          else assert.equal(after, before);
          for (let c = 0; c < 3; c++) {
            const correct = decodeHalf(cohorts[0].color.readUInt16LE(at + c * 2)), control = decodeHalf(wrongColor.readUInt16LE(at + c * 2));
            assert.ok(Number.isFinite(correct) && Number.isFinite(control)); lightingWitnesses += Math.abs(correct - control) > .001;
          }
        }
        assert.equal(changedVisibility, characters);
        if (frame.cameraCase) assert.ok(lightingWitnesses > 0, 'downward view must witness retained character secondary transport');
        records.push({ frame: f, cameraCase: frame.cameraCase ?? 'authored', policy, characterPixels: characters, demandedTiles: demanded, changedVisibility, lightingWitnesses,
          cohorts: cohorts.map(({ label, milliseconds }) => ({ label, warmups: 4, milliseconds })) });
      }
      assert.ok(records.some(r => r.lightingWitnesses > 0));
      assert.deepEqual(errors, []); await background.dispose(); await host.dispose();
      return { executionPassed: true, width: W, height: H, records, errors, adapterInfo, hostAfter: host.getStatus(), backgroundAfter: background.getStatus(),
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual character-excluded primary background, canonical full-character secondary lighting. Sparse/dense equivalence, not completed DOF composition, arbitrary depth peeling or ordinary/native FPS.' };
    } catch (e) { failure = e; throw e; }
    finally {
      if (ticket && !submitted) try { ticket.discard(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const child of [background, host]) try { await child?.dispose(); } catch (e) { cleanup.push(e); }
      if (scoped) try { await device.popErrorScope(); } catch (e) { cleanup.push(e); }
      for (const r of owned.reverse()) try { r.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; device.destroy(); device.removeEventListener('uncapturederror', onError);
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Hidden background cleanup');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' }); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({ executionPassed: r.executionPassed, frames: r.records.length }))).catch(e => { console.error(e); process.exitCode = 1; });

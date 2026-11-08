import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');

// Reuse the actual ordinary gather bodies, not a visual approximation of them.
// This isolated comparison bypasses finishOptics equally for both operators.
export function createLabSparseGather(h) {
  const range = (source, name) => h.builder.functionRange(source, name).text;
  const gather = h.ray.createRayFinishDofWGSL();
  const metadata = h.ray.createRayFocusMetadataWGSL();
  return `struct Frame { flags1:vec4f, resolution:vec4f, optics:vec4f, }
struct Hit { t:f32, }
@group(0) @binding(0) var<uniform> u:Frame;
@group(0) @binding(1) var gbufHit0:texture_storage_2d<rgba32float,read>;
@group(0) @binding(2) var sourceColor:texture_2d<f32>;
@group(0) @binding(3) var gatherOutput:texture_storage_2d<rgba16float,write>;
fn uResolution()->vec2f{return u.resolution.xy;}
fn uEyeOffsetX()->f32{return 0.0;}
fn uFov()->f32{return u.optics.z;}
fn uAperture()->f32{return u.optics.x;}
fn uFocusDist()->f32{return u.optics.y;}
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{
  let uv=(vec2f(pixel)+vec2f(.5)-uResolution()*.5)/uResolution().y;
  return vec2f(uv.x,-uv.y);
}
fn proOutputRadiance(pixel:vec2i)->vec3f{return textureLoad(sourceColor,pixel,0).rgb;}
${['thinLensCocRadius', 'proCocPixels'].map(n => range(metadata, n)).join('\n')}
${['proDepthAt', 'proClampPixel', 'proGatherSample', 'proScreenDofColor'].map(n => range(gather, n)).join('\n')}
@compute @workgroup_size(8,8) fn sparseMain(@builtin(global_invocation_id) gid:vec3u){
  if(any(gid.xy>=textureDimensions(gatherOutput))){return;}
  let p=vec2i(gid.xy);let dims=textureDimensions(gatherOutput);
  let value=proScreenDofColor(p,proScreenUv(p,dims),vec2f(0.0),dims,Hit(textureLoad(gbufHit0,p).w));
  textureStore(gatherOutput,p,vec4f(value,textureLoad(sourceColor,p,0).a));
}`;
}

export async function run([dawn, input, output]) {
  assert.ok([dawn, input, output].every(isAbsolute));
  const inputReportBytes = await readFile(join(input, 'report.json'));
  const inputReport = JSON.parse(inputReportBytes);
  assert.equal(inputReport.width, 512); assert.equal(inputReport.height, 320);
  assert.equal(inputReport.executionPassed, true); assert.deepEqual(inputReport.errors, []);
  assert.deepEqual(inputReport.records.map(r => r.frame), [16, 32, 48]);
  async function load(name) {
    assert.equal(basename(name), name); assert.ok(!name.includes('\\'));
    const pin = inputReport.pins[name]; assert.ok(pin);
    const b = await readFile(join(input, name));
    assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); return b;
  }
  for (const name of Object.keys(inputReport.pins)) await load(name);
  await mkdir(output);
  const pins = {}, save = async (name, bytes) => {
    bytes = Buffer.from(bytes);
    await writeFile(join(output, name), bytes, { flag: 'wx' });
    pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  await save('input-report.json', inputReportBytes);
  await save('tool-source.mjs.txt', await readFile(new URL(import.meta.url)));
  for (const path of ['rhi/webgpu-dof-owner.mjs', 'engine/render/dof-view-plan.mjs', 'engine/render/dof-prefilter-frame.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const h = await loadRayTransport('glass'), ray = h.ray;
  const sources = { prefilter: ray.createRayDofCoherentPrefilterWGSL(), reduce: ray.createRayDofCoherentReduceWGSL(),
    gather: ray.createRayDofSplitGatherWGSL(), coarseGather: ray.createRayDofSplitCoarseGatherWGSL(),
    reconstruct: ray.createRayDofSplitReconstructWGSL(), composite: ray.createRayDofCompositeWGSL() };
  const sparseSource = createLabSparseGather(h);
  for (const [name, code] of Object.entries({ ...sources, sparse: sparseSource })) await save(name + '.wgsl', code);
  const transfer = h.builder.functionRange(ray.createRayFinishToneWGSL(), 'displayTransfer').text;
  const displaySource = `@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var output:texture_storage_2d<rgba8unorm,write>;
${transfer}
@compute @workgroup_size(8,8) fn displayMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=textureDimensions(output))){return;}
 textureStore(output,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));}`;
  await save('display.wgsl', displaySource);
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter && !adapter.info.isFallbackAdapter && adapter.features.has('timestamp-query'));
    const adapterInfo = Object.fromEntries(['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter'].map(k => [k, adapter.info[k]]));
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const owned = [], own = r => (owned.push(r), r), errors = [], cleanupErrors = [];
    let owner, closing = false, scoped = true, frameState = 'none', failure;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    device.pushErrorScope('validation');
    try {
      const W = 512, H = 320;
      const texture = format => own(device.createTexture({ size: [W, H], format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
      const buffer = (size, usage) => own(device.createBuffer({ size, usage }));
      const color = texture('rgba16float'), depth = texture('rgba32float'), target = texture('rgba16float'), display = texture('rgba8unorm');
      const uniforms = buffer(48, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const rawRead = buffer(W * H * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const pngRead = buffer(W * H * 4, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const inputRead = buffer(W * H * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const queries = own(device.createQuerySet({ type: 'timestamp', count: 32 }));
      const queryResolve = buffer(256, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
      const queryRead = buffer(256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      async function compile(code, entryPoint) {
        const module = device.createShaderModule({ code });
        const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error')
          .map(m => ({ message: m.message, line: m.lineNum, column: m.linePos }));
        assert.deepEqual(errors, [], entryPoint);
        return device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
      }
      const sparse = await compile(sparseSource, 'sparseMain'), displayPipeline = await compile(displaySource, 'displayMain');
      const group = (pipeline, entries) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
      const sparseGroup = group(sparse, [{ binding: 0, resource: { buffer: uniforms } }, { binding: 1, resource: depth.createView() },
        { binding: 2, resource: color.createView() }, { binding: 3, resource: target.createView() }]);
      const displayGroup = group(displayPipeline, [{ binding: 0, resource: target.createView() }, { binding: 1, resource: display.createView() }]);
      owner = createWebGPUDofOwner({ device, coherent: true, split: true,
        shaderFactories: Object.fromEntries(Object.entries(sources).map(([k, code]) => [k, () => code])) });
      await owner.prepare({ enabled: true });
      const records = [], map = async b => {
        await b.mapAsync(GPUMapMode.READ);
        try { return Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); }
      };
      for (const inputRecord of inputReport.records) {
        const f = inputRecord.frame, inputColor = await load(inputRecord.color), inputDepth = await load(inputRecord.depth), material = await load(inputRecord.material), uniform = await load(inputRecord.uniform);
        assert.equal(inputColor.length, W * H * 8); assert.equal(inputDepth.length, W * H * 16); assert.equal(uniform.length, 512);
        assert.equal(uniform.readFloatLE(107 * 4), 0, 'comparison requires centered AA coverage');
        await save(`frame${f}-input-color.bin`, inputColor); await save(`frame${f}-input-depth.bin`, inputDepth); await save(`frame${f}-uniform.bin`, uniform);
        assert.equal(material.length, W * H * 8); await save(`frame${f}-material.bin`, material);
        const isCharacter = p => (Math.round(decodeHalf(material.readUInt16LE(p * 8 + 4))) & 2) !== 0;
        let bounds = [W, H, -1, -1];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isCharacter(y * W + x))
          bounds = [Math.min(bounds[0], x), Math.min(bounds[1], y), Math.max(bounds[2], x), Math.max(bounds[3], y)];
        assert.ok(bounds[2] >= bounds[0] && bounds[3] >= bounds[1]);
        const focusPixel = [Math.round((bounds[0] + bounds[2]) / 2), Math.round((bounds[1] + bounds[3]) / 2)];
        const focusedIndex = focusPixel[1] * W + focusPixel[0]; assert.ok(isCharacter(focusedIndex));
        const focusDepth = inputDepth.readFloatLE(focusedIndex * 16 + 12);
        const authoredOptics = { apertureDiameter: uniform.readFloatLE(10 * 4), focusDistance: uniform.readFloatLE(11 * 4), fovScale: Math.tan(uniform.readFloatLE(7 * 4) * Math.PI / 360) };
        assert.ok(authoredOptics.apertureDiameter > 0 && authoredOptics.focusDistance > 0 && authoredOptics.fovScale > 0);
        device.queue.writeTexture({ texture: color }, inputColor, { bytesPerRow: W * 8 }, [W, H]);
        device.queue.writeTexture({ texture: depth }, inputDepth, { bytesPerRow: W * 16 }, [W, H]);
        for (const [method, mode] of [['sparse', 1], ['split', 1], ['split', 2], ['split', 3], ['focused', 3]]) {
          const optics = { ...authoredOptics, ...(method === 'focused' ? { focusDistance: focusDepth } : {}) };
          const packet = new Float32Array(12); packet[3] = mode; packet.set([W, H], 4); packet.set([optics.apertureDiameter, optics.focusDistance, uniform.readFloatLE(7 * 4)], 8);
          device.queue.writeBuffer(uniforms, 0, packet);
          // Two warmups plus eight measured consecutive submissions. Readback
          // and image transfer are outside each measured reconstruction interval.
          let last, intervals = [], names;
          for (let repeat = 0; repeat < 10; repeat++) {
            const encoder = device.createCommandEncoder(), labels = [];
            const wrapped = { beginComputePass(descriptor = {}) {
              const i = labels.length; assert.ok(i < 16); labels.push(descriptor.label ?? 'dof');
              return encoder.beginComputePass({ ...descriptor, timestampWrites: { querySet: queries, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 } });
            } };
            if (method === 'sparse') {
              const p = wrapped.beginComputePass({ label: 'ordinary-sparse-gather' }); p.setPipeline(sparse); p.setBindGroup(0, sparseGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end();
            } else {
              owner.beginFrame(); frameState = 'encoded';
              assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder: wrapped, depth, color, target, inputRect: [0, 0, W, H], mode, seed: 0, ...optics }), true);
            }
            encoder.resolveQuerySet(queries, 0, labels.length * 2, queryResolve, 0);
            encoder.copyBufferToBuffer(queryResolve, 0, queryRead, 0, labels.length * 16);
            if (repeat === 9) {
              const p = encoder.beginComputePass(); p.setPipeline(displayPipeline); p.setBindGroup(0, displayGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end();
              encoder.copyTextureToBuffer({ texture: target }, { buffer: rawRead, bytesPerRow: W * 8 }, [W, H]);
              encoder.copyTextureToBuffer({ texture: display }, { buffer: pngRead, bytesPerRow: W * 4 }, [W, H]);
              encoder.copyTextureToBuffer({ texture: color }, { buffer: inputRead, bytesPerRow: W * 8 }, [W, H]);
            }
            device.queue.submit([encoder.finish()]);
            if (method !== 'sparse') { frameState = 'submitted'; owner.afterSubmit(); frameState = 'none'; }
            const times = await map(queryRead), first = times.readBigUInt64LE(0), end = times.readBigUInt64LE((labels.length * 2 - 1) * 8);
            assert.ok(end >= first && end - first < 120000000000n);
            await save(`frame${f}-${method}${mode}-time${repeat}.bin`, times.subarray(0, labels.length * 16));
            intervals.push(Number(end - first) / 1e6); names = labels;
            if (repeat === 9) {
              const raw = await map(rawRead), png = new PNG({ width: W, height: H }); png.data.set(await map(pngRead));
              assert.deepEqual(await map(inputRead), inputColor, 'borrowed sharp HDR input changed');
              for (let p = 0; p < W * H; p++) {
                assert.equal(raw.readUInt16LE(p * 8 + 6), inputColor.readUInt16LE(p * 8 + 6));
                for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(decodeHalf(raw.readUInt16LE(p * 8 + c * 2))));
              }
              if (method === 'focused') for (let c = 0; c < 3; c++)
                assert.equal(raw.readUInt16LE(focusedIndex * 8 + c * 2), inputColor.readUInt16LE(focusedIndex * 8 + c * 2), 'focused interior character pixel changed');
              await save(`frame${f}-${method}${mode}.bin`, raw); await save(`frame${f}-${method}${mode}.png`, PNG.sync.write(png)); last = sha(raw);
            }
          }
          records.push({ frame: f, method, mode, optics, ...(method === 'focused' ? { focusPixel, focusDepth } : {}), warmups: 2, intervalsMs: intervals, labels: names, outputSha256: last });
        }
      }
      const validation = await device.popErrorScope(); scoped = false; if (validation) errors.push(validation.message);
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
      await owner.dispose();
      return { executionPassed: true, width: W, height: H, adapterInfo, records, errors, cleanupErrors, ownerAfter: owner.getStatus(),
        qualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false,
        scope: 'Actual sharp Lab transport inputs through ordinary sparse Multiply versus shared split reconstruction. Reconstruction-only timestamps, not scene/whole-game FPS. All split selectors currently use one deterministic operator; hidden-surface/motion history acceptance open.' };
    } catch (error) { failure = error; throw error; }
    finally {
      if (frameState === 'encoded') {
        try { owner.discardFrame(); frameState = 'none'; } catch (e) { cleanupErrors.push(String(e)); }
      }
      await device.queue.onSubmittedWorkDone().catch(e => cleanupErrors.push(String(e)));
      if (frameState === 'submitted' && owner?.getStatus().frameOpen) {
        try { owner.afterSubmit(); frameState = 'none'; } catch (e) { cleanupErrors.push(String(e)); }
      }
      try { await owner?.dispose(); } catch (e) { cleanupErrors.push(String(e)); }
      if (scoped) await device.popErrorScope().catch(e => cleanupErrors.push(String(e)));
      for (const r of owned.reverse()) try { r.destroy(); } catch (e) { cleanupErrors.push(String(e)); }
      closing = true; device.destroy(); device.removeEventListener('uncapturederror', listener);
      if (cleanupErrors.length) throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors, 'Lab reconstruction cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...result, pins }, null, 2), { flag: 'wx' }); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({ executionPassed: r.executionPassed, records: r.records.length }))).catch(e => { console.error(e); process.exitCode = 1; });

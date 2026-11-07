import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { PNG } from 'pngjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { planDofReactiveView } from '../engine/render/dof-reactive-plan.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

const W = 512, H = 256, N = W * H, ROW = W * 8;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function half(v) {
  assert.ok(Number.isFinite(v) && v >= 0 && v <= 65504);
  let lo = 0, hi = 0x7bff;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (decodeHalf(m) < v) lo = m + 1; else hi = m; }
  if (!lo) return 0;
  const a = v - decodeHalf(lo - 1), b = decodeHalf(lo) - v;
  return a < b || (a === b && (lo & 1)) ? lo - 1 : lo;
}
export function postMixHalfBounds(historyWord, currentWord) {
  const history = decodeHalf(historyWord), current = decodeHalf(currentWord);
  assert.ok(Number.isInteger(historyWord) && historyWord >= 0 && historyWord <= 65535 &&
    Number.isInteger(currentWord) && currentWord >= 0 && currentWord <= 65535);
  assert.ok(Number.isFinite(history) && history >= 0 && Number.isFinite(current) && current >= 0);
  // With f16 inputs and exact .75/.25 weights, this real dyadic mixture fits
  // binary64 exactly. The fixture does not require a particular f16 store
  // rounding mode: admit only its two adjacent f16 bounds (one if exact).
  const value = .75 * history + .25 * current;
  const nearest = half(value), rounded = decodeHalf(nearest);
  const lower = rounded > value ? nearest - 1 : nearest;
  const upper = rounded < value ? nearest + 1 : nearest;
  return { value, nearest, lower, upper };
}
const MASK_COPY = `@group(0) @binding(0) var maskIn: texture_2d<f32>;
@group(0) @binding(1) var maskOut: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8,8)
fn maskCopyMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.z!=0u || any(gid.xy>=textureDimensions(maskOut))) {return;}
  textureStore(maskOut,vec2i(gid.xy),textureLoad(maskIn,vec2i(gid.xy),0));
}`;

export async function runDofReactive([modulePath, output, variant = 'area']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output), 'Require absolute Dawn index.js and NEW output directory');
  assert.ok(['area', 'coherent', 'split'].includes(variant));
  const split = variant === 'split', coherent = split || variant === 'coherent';
  await mkdir(output);
  const h = await loadRayTransport('specular'), ray = h.ray;
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/post.js', import.meta.url), 'utf8'), { window: h.window });
  const build = pass => h.manifest.buildRayPassWGSL(ray, pass, { maxSpheres: 32, worldGeometry: true,
    primaryWater: false, globalRelief: false, cloudTransport: false });
  const factories = { prefilter: coherent ? ray.createRayDofCoherentPrefilterWGSL : ray.createRayDofLayerPrefilterWGSL,
    reduce: coherent ? ray.createRayDofCoherentReduceWGSL : ray.createRayDofReduceWGSL,
    gather: split ? ray.createRayDofSplitGatherWGSL : coherent ? ray.createRayDofCoherentGatherWGSL : ray.createRayDofAreaGatherWGSL, composite: ray.createRayDofCompositeWGSL,
    reactiveSeed: ray.createRayDofReactiveSeedWGSL,
    reactiveHorizontal: () => ray.createRayDofReactiveDilateWGSL('horizontal'),
    reactiveVertical: () => ray.createRayDofReactiveDilateWGSL('vertical') };
  if (split) {
    factories.coarseGather = ray.createRayDofSplitCoarseGatherWGSL;
    factories.reconstruct = ray.createRayDofSplitReconstructWGSL;
  }
  const sources = { control: build('outputResolved'), reactive: build('outputResolvedReactive'),
    post: h.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float'), maskCopy: MASK_COPY };
  for (const [name, factory] of Object.entries(factories)) sources[name] = factory();
  const pins = [];
  const save = async (file, bytes) => { await writeFile(join(output, file), bytes, { flag: 'wx' });
    const pin = { file, bytes: bytes.byteLength, sha256: sha(bytes) }; pins.push(pin); return pin; };
  for (const [name, text] of Object.entries(sources)) await save(name + '.wgsl', Buffer.from(text));
  for (const path of ['rhi/webgpu-dof-owner.mjs', 'engine/render/dof-view-plan.mjs', 'engine/render/dof-reactive-plan.mjs']) {
    const text = (await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    await save(path.replaceAll('/', '_') + '.txt', Buffer.from(text));
  }
  const struct = /struct FrameUniforms\s*\{([^}]+)\}/.exec(h.window.EngineWgslModuleSelector.maskStageComments(sources.control))[1];
  const fields = [...struct.matchAll(/(\w+)\s*:\s*vec4f\s*,/g)].map(m => m[1]);
  assert.equal(struct.replace(/\w+\s*:\s*vec4f\s*,/g, '').trim(), '');
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    assert.ok(adapter); assert.equal(adapter.info.isFallbackAdapter, false); assert.ok(adapter.limits.maxStorageTexturesPerShaderStage >= 7);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const owned = [], errors = [], cleanupErrors = []; let owner, failure, result, closing = false;
    const onError = event => errors.push(String(event.error?.message ?? event.error));
    device.addEventListener('uncapturederror', onError);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    const own = r => { owned.push(r); return r; };
    const buffer = (size, usage) => own(device.createBuffer({ size, usage }));
    const texture = (format = 'rgba16float', width = W, height = H) => own(device.createTexture({ size: [width, height], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const upload = (t, bytes, stride = 8, width = W, height = H) => device.queue.writeTexture({ texture: t }, bytes, { bytesPerRow: width * stride }, [width, height]);
    try {
      const pipelines = {};
      for (const [id, entryPoint] of [['control', 'outputMain'], ['reactive', 'outputMain'], ['post', 'postMain'], ['maskCopy', 'maskCopyMain']]) {
        const module = device.createShaderModule({ code: sources[id] });
        const info = await module.getCompilationInfo(); assert.ok(!info.messages.some(m => m.type === 'error'), JSON.stringify(info.messages));
        pipelines[id] = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
      }
      owner = createWebGPUDofOwner({ device, shaderFactories: factories, reactive: true, coherent, split });
      assert.equal(await owner.prepare(), false); assert.equal(owner.getStatus().retainedBytes, 0);
      assert.equal(await owner.prepare({ enabled: true }), true);
      const prepared = owner.getStatus();
      const raw = texture(), depth = texture('rgba32float'), material = texture(), motion = texture(), blurred = texture();
      const hit1 = texture(), hit3 = texture(), mask = texture('rgba8unorm');
      const zeros = new Uint16Array(N * 4); upload(hit1, zeros); upload(hit3, zeros); upload(motion, zeros);
      await save('input-motion.bin', zeros);
      const uniform = new Float32Array(Math.ceil(fields.length * 16 / 256) * 64);
      const set = (name, values) => { const i = fields.indexOf(name); assert.ok(i >= 0); uniform.set(values, i * 4); };
      set('resolutionEyeTime', [W, H, 0, 0]); set('camPosFov', [0, 0, 0, 60]);
      set('camAnglesApertureFocus', [0, 0, .4, 2]); set('flags1', [0, 0, 0, 3]); set('flags2', [0, 1, 0, 0]);
      set('cameraForward', [0, 0, 1, 0]); set('cameraRight', [1, 0, 0, 0]); set('cameraUp', [0, 1, 0, 0]);
      set('prevCamForward', [0, 0, 1, 0]); set('prevCamRight', [1, 0, 0, -1]); set('prevCamUp', [0, 1, 0, 0]);
      set('sunDirIntensity', [0, 1, 0, 0]); set('bodyCenterRadius', [0, -6371000, 0, 0]); set('characterParams', [0, 6371000, 0, 0]);
      const sceneUniform = buffer(uniform.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(sceneUniform, 0, uniform); await save('scene-uniform.bin', uniform);
      const spheres = buffer(32 * 64, GPUBufferUsage.STORAGE), boxes = buffer(96, GPUBufferUsage.STORAGE);
      const postUniform = buffer(208, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const velocity = texture('rgba16float', 32, 16); upload(velocity, new Uint16Array(32 * 16 * 4), 8, 32, 16);
      const chains = ['control', 'reactive'].map(id => ({ id, scene: texture(), focus: texture(), post: texture(), previous: texture(), accum: texture() }));
      const group = (pipeline, index, resources) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries: resources.map(([binding, r]) => ({ binding,
        resource: r.createView ? r.createView() : r.buffer ? r : { buffer: r } })) });
      const common = [[0, sceneUniform], [1, spheres], [6, boxes]];
      const finalGroup0 = Object.fromEntries(chains.map(c => [c.id, group(pipelines[c.id], 0, common)]));
      const postGroups = chains.map(c => group(pipelines.post, 0, [[0, c.scene], [1, c.post], [2, postUniform],
        [3, c.previous], [4, c.accum], [5, c.focus], [6, velocity], [7, velocity]]));
      for (const c of chains) { upload(c.previous, zeros); upload(c.accum, zeros); }
      const sampled = [[raw, 8, 'raw'], [blurred, 8, 'owner'], [mask, 4, 'mask'], ...chains.flatMap(c =>
        [[c.scene, 8, c.id + '-scene'], [c.focus, 8, c.id + '-focus'], [c.post, 8, c.id + '-post']])];
      const reads = sampled.map(([, stride]) => buffer(W * H * stride, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ));
      const frameResults = [], priorPost = [null, null], probes = [[150, 128], [400, 128], [4, 4]];
      const u16 = (bytes, p, channel = 0) => bytes.readUInt16LE(p * 8 + channel * 2);
      const floats = (bytes, p) => Array.from({ length: 4 }, (_, c) => decodeHalf(u16(bytes, p, c)));
      for (let frame = 0; frame < 3; frame++) {
        const background = .125, safePatch = frame === 0 ? .125 : .25;
        const barX = frame === 0 ? 128 : frame === 1 ? 384 : -100;
        const color = new Uint16Array(N * 4), hits = new Float32Array(N * 4), tags = new Uint16Array(N * 4);
        for (let p = 0; p < N; p++) {
          const x = p % W, y = Math.floor(p / W), bar = x >= barX && x < barX + 4 && y >= 124 && y < 132;
          const base = x < 32 && y < 32 ? safePatch : background;
          color.set(bar ? [half(12), 0, 0, half(.375)] : [half(base), half(base), half(base), half(.375)], p * 4);
          hits[p * 4 + 2] = 1; hits[p * 4 + 3] = bar ? .8 : 2;
          tags[p * 4 + 2] = bar ? half(2) : 0; tags[p * 4 + 3] = 0xbc00;
        }
        upload(raw, color); upload(depth, hits, 16); upload(material, tags);
        await save(`frame${frame}-input-color.bin`, color); await save(`frame${frame}-input-depth.bin`, hits); await save(`frame${frame}-input-material.bin`, tags);
        const postPacket = new Float32Array(52); postPacket.set([W, H], 0); postPacket[8] = .25; postPacket[9] = frame === 0 ? 1 : 0;
        postPacket[14] = postPacket[19] = 60; postPacket[15] = -1;
        postPacket.set([0, 0, 1], 20); postPacket.set([1, 0, 0], 24); postPacket.set([0, 1, 0], 28);
        postPacket.set([0, 0, 1], 36); postPacket.set([1, 0, 0], 40); postPacket.set([0, 1, 0], 44); postPacket.set([0, 0, W, H], 48);
        device.queue.writeBuffer(postUniform, 0, postPacket); await save(`frame${frame}-post-uniform.bin`, postPacket);
        const poison = new Uint16Array(N * 4).fill(0x7e00);
        upload(blurred, poison); for (const c of chains) { upload(c.scene, poison); upload(c.focus, poison); upload(c.post, poison); }
        upload(mask, new Uint8Array(N * 4).fill(0x7f), 4);
        const encoder = device.createCommandEncoder(); owner.beginFrame();
        assert.equal(owner.encodeView({ enabled: true, key: 'mono', encoder, depth, color: raw, target: blurred, material, motion,
          inputRect: [0, 0, W, H], mode: 3, seed: 0, apertureDiameter: .4, focusDistance: 2, fovScale: Math.tan(Math.PI / 6) }), true);
        const maskView = owner.getReactiveMaskView('mono');
        const copyGroup = device.createBindGroup({ layout: pipelines.maskCopy.getBindGroupLayout(0), entries: [
          { binding: 0, resource: maskView }, { binding: 1, resource: mask.createView() }] });
        const copyPass = encoder.beginComputePass({ label: 'diagnostic-mask-copy' }); copyPass.setPipeline(pipelines.maskCopy); copyPass.setBindGroup(0, copyGroup);
        copyPass.dispatchWorkgroups(W / 8, H / 8); copyPass.end();
        for (let i = 0; i < chains.length; i++) {
          const c = chains[i], resources = [[0, depth], [1, hit1], [2, material], [3, hit3], [5, blurred], [6, c.scene], [7, c.focus]];
          const entries = resources.map(([binding, t]) => ({ binding, resource: t.createView() }));
          if (c.id === 'reactive') entries.push({ binding: 8, resource: maskView });
          const bindings = device.createBindGroup({ layout: pipelines[c.id].getBindGroupLayout(1), entries });
          const final = encoder.beginComputePass({ label: c.id + '-final' }); final.setPipeline(pipelines[c.id]); final.setBindGroup(0, finalGroup0[c.id]); final.setBindGroup(1, bindings);
          final.dispatchWorkgroups(W / 8, H / 8); final.end();
          const post = encoder.beginComputePass({ label: c.id + '-production-post' }); post.setPipeline(pipelines.post); post.setBindGroup(0, postGroups[i]);
          post.dispatchWorkgroups(W / 8, H / 8); post.end();
          encoder.copyTextureToTexture({ texture: c.post }, { texture: c.previous }, [W, H]);
          encoder.copyTextureToTexture({ texture: c.post }, { texture: c.accum }, [W, H]);
        }
        sampled.forEach(([texture, stride], i) => encoder.copyTextureToBuffer({ texture }, { buffer: reads[i], bytesPerRow: W * stride }, [W, H]));
        device.queue.submit([encoder.finish()]); owner.afterSubmit();
        const packets = {};
        for (let i = 0; i < reads.length; i++) {
          const r = reads[i]; await r.mapAsync(GPUMapMode.READ);
          try { packets[sampled[i][2]] = Buffer.from(r.getMappedRange().slice(0)); } finally { r.unmap(); }
          await save(`frame${frame}-${sampled[i][2]}.bin`, packets[sampled[i][2]]);
        }
        assert.deepEqual(packets.raw, Buffer.from(color.buffer), 'DOF mutated raw HDR input');
        let maskedCount = 0, permittedNonNearestStores = 0;
        for (let p = 0; p < N; p++) {
          const maskByte = packets.mask[p * 4]; assert.ok(maskByte === 0 || maskByte === 255); maskedCount += maskByte === 255;
          assert.equal(u16(packets.owner, p, 3), half(.375), 'Owner replaced raw alpha');
          for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(decodeHalf(u16(packets.owner, p, c))), 'Nonfinite owner output');
          const expectedEligibility = tags[p * 4 + 2] === half(2) ? 0 : half(1);
          assert.equal(u16(packets['control-scene'], p, 3), expectedEligibility);
          assert.equal(u16(packets['reactive-scene'], p, 3), maskByte === 255 ? 0 : expectedEligibility);
          for (let c = 0; c < 3; c++) assert.equal(u16(packets['control-scene'], p, c), u16(packets['reactive-scene'], p, c), 'Reactive final changed RGB');
          for (let i = 0; i < chains.length; i++) {
            const id = chains[i].id, scene = packets[id + '-scene'], focus = packets[id + '-focus'], post = packets[id + '-post'];
            assert.equal(u16(focus, p), 0); assert.equal(u16(focus, p, 2), 0); assert.equal(u16(focus, p, 3), 0);
            const eligible = u16(scene, p, 3) === half(1);
            assert.equal(u16(post, p, 3), u16(scene, p, 3));
            for (let c = 0; c < 3; c++) {
              const current = decodeHalf(u16(scene, p, c)); assert.ok(Number.isFinite(current));
              const blend = frame > 0 && eligible && u16(priorPost[i], p, 3) === half(1);
              const actual = u16(post, p, c);
              if (blend) {
                const expected = postMixHalfBounds(u16(priorPost[i], p, c), u16(scene, p, c));
                assert.ok(actual === expected.lower || actual === expected.upper,
                  `${id} frame${frame} p${p} channel${c} post oracle: ${actual} outside [${expected.lower},${expected.upper}]`);
                if (actual !== expected.nearest) permittedNonNearestStores++;
              } else assert.equal(actual, u16(scene, p, c), `${id} frame${frame} p${p} bypass must be exact`);
            }
          }
        }
        if (frame < 2) assert.ok(maskedCount > 0 && maskedCount < N, 'Reactive mask must be local, not empty or global');
        else assert.equal(maskedCount, 0, 'No actor or projected motion remains');
        const probeRecords = probes.map(([x, y]) => { const p = y * W + x; return { x, y, mask: packets.mask[p * 4],
          current: floats(packets['reactive-scene'], p), controlPost: floats(packets['control-post'], p), reactivePost: floats(packets['reactive-post'], p) }; });
        const safe = probeRecords[2]; assert.equal(safe.mask, 0);
        const expectedSafe = [.125, .15625, .1796875][frame];
        assert.equal(safe.reactivePost[0], expectedSafe); assert.equal(safe.controlPost[0], expectedSafe);
        if (frame === 0) { assert.equal(probeRecords[0].mask, 255); assert.ok(probeRecords[0].current[0] > background); }
        if (frame > 0) {
          const probe = probeRecords[frame - 1], p = probe.y * W + probe.x;
          assert.equal(probe.mask, 0, 'Old halo has no current unsafe source nearby');
          assert.equal(u16(priorPost[1], p, 3), 0, 'Previous unsafe eligibility must block stale history');
          for (let c = 0; c < 3; c++) assert.equal(u16(packets['reactive-post'], p, c), u16(packets['reactive-scene'], p, c));
          assert.ok(probe.controlPost[0] > probe.current[0], 'Unmasked control must exhibit a real stale red trail');
        }
        for (const id of ['control', 'reactive']) {
          const bytes = packets[id + '-post'], png = new PNG({ width: W, height: H });
          for (let p = 0; p < N; p++) { for (let c = 0; c < 3; c++) { const v = decodeHalf(u16(bytes, p, c)); png.data[p * 4 + c] = Math.round(255 * (v / (1 + v)) ** (1 / 2.2)); } png.data[p * 4 + 3] = 255; }
          await save(`frame${frame}-${id}-post.png`, PNG.sync.write(png));
        }
        frameResults.push({ frame, bar: barX < 0 ? null : [barX, 124, 4, 8], background,
          safePatch: { rect: [0, 0, 32, 32], radiance: safePatch }, maskedCount, permittedNonNearestStores,
          safeHistoryBlend: expectedSafe, probes: probeRecords });
        priorPost[0] = packets['control-post']; priorPost[1] = packets['reactive-post'];
      }
      owner.beginFrame(); assert.equal(owner.encodeView({ enabled: false }), false);
      device.queue.submit([device.createCommandEncoder().finish()]); owner.afterSubmit(); assert.equal(owner.getStatus().views, 0);
      await owner.dispose(); assert.equal(owner.getStatus().retainedBytes, 0); assert.equal(owner.getStatus().retirementJobs, 0);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      result = { passed: true, width: W, height: H, frames: frameResults, preparedStages: prepared.stages,
        reactivePlan: planDofReactiveView({ inputRect: [0, 0, W, H] }), adapter: adapter.info.description,
        variant, sourceHashes: Object.fromEntries(Object.entries(sources).map(([id, code]) => [id, sha(code)])),
        offAndDisposedRetainedBytes: 0, disposedOwnerStatus: owner.getStatus(), errors,
        postOracle: 'Exact real .75/.25 dyadic mixture bracketed by adjacent f16 values; exact representable mixtures and history bypass remain bit-exact. No blanket word/epsilon tolerance.',
        scope: 'Controlled three-frame real DOF owner, final eligibility and production post history; diagnostic mask-copy pass is not production work. No ordinary game/native/beauty/FPS acceptance',
        visualQualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false };
    } catch (e) { failure = e; }
    finally {
      try { if (owner?.getStatus().frameOpen) owner.discardFrame(); await owner?.dispose(); } catch (e) { cleanupErrors.push(e); }
      for (const r of owned) { try { r.destroy(); } catch (e) { cleanupErrors.push(e); } }
      closing = true; let destroyed = false;
      try { device.destroy(); destroyed = true; } catch (e) { cleanupErrors.push(e); }
      if (destroyed) { let timer; try { await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Device destruction timeout')), 2000); })]); }
        catch (e) { cleanupErrors.push(e); } finally { clearTimeout(timer); } }
      try { device.removeEventListener('uncapturederror', onError); } catch (e) { cleanupErrors.push(e); }
    }
    if (failure || cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'DOF reactive gate failed');
    assert.deepEqual(errors, []); return { ...result, artifacts: pins, cleanupErrors: [] };
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report)); return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  runDofReactive(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });

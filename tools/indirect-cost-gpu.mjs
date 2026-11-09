import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {buildEarthHouseImageFixture} from './helpers/earth-house-image-fixture.mjs';
import {createIndirectCostAblation, summarizeIndirectCostPairs} from './research/indirect-cost-ablation.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function run([dawn, output, selected]) {
  assert.ok([dawn, output, selected].every(isAbsolute));
  const git = args => execFileSync('git', ['-C', selected, ...args], {encoding:'utf8', windowsHide:true}).trim();
  assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '');
  const revision = git(['rev-parse', 'HEAD']);
  const evidence = new URL('../docs/evidence/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('indirect-selected-release-20261109/index.json', evidence)));
  const archived = async name => {
    const pin = index.artifacts[name]; assert.ok(pin, name);
    assert.match(pin.file, /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/);
    const bytes = await readFile(new URL(pin.file, evidence));
    assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
  };
  const fixture = await buildEarthHouseImageFixture();
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)), JSON.parse(await archived('fixture.json')));
  const {width:W, height:H, geometry} = fixture;
  const h = await import(pathToFileURL(join(selected, 'tests/helpers/ray-transport.mjs')).href).then(m => m.loadRayTransport('glass'));
  const selector = h.window.EngineWgslModuleSelector;
  vm.runInNewContext(await readFile(join(selected, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), {window:h.window});
  const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
  const priorContracts = JSON.parse(await archived('contracts.json'));
  const consumedContracts = c => ({sceneLayout:c.sceneLayout,
    layouts:{primary:c.layouts.primary, shade:c.layouts.shade, indirect:c.layouts.indirect},
    bindings:{primary:c.bindings.primary, shade:c.bindings.shade, indirect:c.bindings.indirect}});
  assert.deepEqual(JSON.parse(JSON.stringify(consumedContracts(contracts))), consumedContracts(priorContracts));
  const params = {maxSpheres:geometry.spheres.length, worldGeometry:true, orbitalGeometry:false,
    primaryWater:false, globalRelief:false, cloudTransport:false, lineLighting:false,
    pointDiffuseSky:true, physicalIndirect:true};
  const trace = selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray, 'trace', params), 'traceMain');
  assert.equal(trace, (await archived('trace.wgsl')).toString());
  const direct = selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray, 'direct', params), 'directMain');
  assert.equal(direct, (await archived('direct.wgsl')).toString());
  const canonical = selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray, 'indirect', params), 'indirectMain');
  const roles = ['canonical', 'flat-atmosphere', 'flat-atmosphere-no-secondary'];
  const sources = Object.fromEntries(roles.map(role => [role, createIndirectCostAblation({canonical, role,
    functionRange:selector.functionRange, selectStageModuleSource:selector.selectStageModuleSource})]));
  await mkdir(output);
  const pins = {}, save = async (name, raw) => {
    const bytes = typeof raw === 'string' ? Buffer.from(raw) : Buffer.from(raw);
    await writeFile(join(output, name), bytes, {flag:'wx'}); pins[name] = {bytes:bytes.length, sha256:sha(bytes)};
  };
  await save('fixture.json', JSON.stringify(fixture)); await save('trace.wgsl', trace);
  await save('tool-source.mjs', await readFile(new URL('./indirect-cost-gpu.mjs', import.meta.url)));
  await save('ablation-source.mjs', await readFile(new URL('./research/indirect-cost-ablation.mjs', import.meta.url)));
  for (const [role, source] of Object.entries(sources)) await save(role + '.wgsl', source);
  const inputs = new Map();
  for (const binding of [1,6,7,12,16,17,18]) {
    const bytes = await archived('binding' + binding + '.bin'); inputs.set(binding, bytes);
    await save('binding' + binding + '.bin', bytes);
  }
  const base = await archived('direct.bin'); await save('base.bin', base);
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({forceFallbackAdapter:false, powerPreference:'high-performance'});
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({requiredFeatures:['timestamp-query'], requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const owned = [], errors = []; let closing = false, scoped = false;
    const listener = event => errors.push(String(event.error.message)); device.addEventListener('uncapturederror', listener);
    const lost = device.lost.then(info => {if (!closing || info.reason !== 'destroyed') errors.push(String(info.message));});
    const own = resource => (owned.push(resource), resource);
    const buffer = (data, usage) => {
      const b = own(device.createBuffer({size:typeof data === 'number' ? data : data.byteLength, usage}));
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      device.pushErrorScope('validation'); scoped = true;
      const storages = new Map([...inputs].map(([binding, bytes]) => [binding, buffer(bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)]));
      const dummy = own(device.createTexture({size:[1,1], format:'rgba8unorm', usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST}));
      device.queue.writeTexture({texture:dummy}, new Uint8Array([90,105,65,255]), {bytesPerRow:4}, [1,1]);
      const sampler = device.createSampler({minFilter:'linear', magFilter:'linear'}), dummyView = dummy.createView();
      const g0 = device.createBindGroupLayout({entries:contracts.sceneLayout});
      const textures = new Map();
      const target = binding => {
        if (!textures.has(binding)) textures.set(binding, own(device.createTexture({size:[W,H], format:binding === 0 ? 'rgba32float' : 'rgba16float',
          usage:GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST})));
        return textures.get(binding);
      };
      const layouts = {}, groups = {};
      for (const key of ['primary', 'indirect']) {
        layouts[key] = device.createBindGroupLayout({entries:contracts.layouts[key]});
        groups[key] = device.createBindGroup({layout:layouts[key], entries:contracts.bindings[key].map(binding => ({binding, resource:target(binding).createView()}))});
      }
      device.queue.writeTexture({texture:target(4)}, base, {bytesPerRow:W*8}, [W,H]);
      const pipelines = {}, compileMs = {};
      for (const [role, source] of Object.entries({trace, ...sources})) {
        const start = performance.now(), module = device.createShaderModule({code:source});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        pipelines[role] = await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0, layouts[role === 'trace' ? 'primary' : 'indirect']]}),
          compute:{module, entryPoint:role === 'trace' ? 'traceMain' : 'indirectMain'}});
        compileMs[role] = performance.now() - start;
      }
      const group0 = frame => {
        const uniform = buffer(frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        return device.createBindGroup({layout:g0, entries:contracts.sceneLayout.map(({binding}) => ({binding,
          resource:binding === 0 ? {buffer:uniform} : storages.has(binding) ? {buffer:storages.get(binding)} : binding === 2 ? sampler : dummyView}))});
      };
      const encode = (encoder, role, group, timestamps) => {
        if (role !== 'trace') encoder.copyTextureToTexture({texture:target(4)}, {texture:target(8)}, [W,H]);
        const pass = encoder.beginComputePass(timestamps ? {timestampWrites:timestamps} : {});
        pass.setPipeline(pipelines[role]); pass.setBindGroup(0, group); pass.setBindGroup(1, groups[role === 'trace' ? 'primary' : 'indirect']);
        // Timestamp quantization can erase the tiny destructive control. Batch
        // identical dispatches in timed spans; report amortized throughput only.
        for (let repeat = 0; repeat < (timestamps ? 128 : 1); repeat++) pass.dispatchWorkgroups(W/8, H/8);
        pass.end();
      };
      const initial = group0(fixture.frame), setup = device.createCommandEncoder();
      encode(setup, 'trace', initial); device.queue.submit([setup.finish()]); await device.queue.onSubmittedWorkDone();
      // Warm both reference workloads; compilation and CPU fences stay untimed.
      for (let batch = 0; batch < 4; batch++) {
        const warm = device.createCommandEncoder();
        for (let i = 0; i < 64; i++) encode(warm, i % 2 ? 'canonical' : 'flat-atmosphere', initial);
        device.queue.submit([warm.finish()]); await device.queue.onSubmittedWorkDone();
      }
      const querySet = own(device.createQuerySet({type:'timestamp', count:192}));
      const encoder = device.createCommandEncoder(), order = [], reads = {}; let query = 0;
      const capture = (name, texture, bytesPerPixel) => {
        const read = buffer(W*H*bytesPerPixel, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
        encoder.copyTextureToBuffer({texture}, {buffer:read, bytesPerRow:W*bytesPerPixel}, [W,H]); reads[name] = read;
      };
      capture('hit.bin', target(0), 16);
      for (let cohort = 0; cohort < 16; cohort++) {
        const frame = fixture.frame; frame[123] = cohort + 1; const group = group0(frame); await save('frame-' + cohort + '.bin', Buffer.from(frame.buffer));
        for (const role of cohort % 2 ? roles.slice(1).reverse() : roles.slice(1)) {
          const referenceRole = role === 'flat-atmosphere' ? 'canonical' : 'flat-atmosphere';
          const firstQuery = query;
          for (const phase of ['before', 'variant', 'after']) {
            encode(encoder, phase === 'variant' ? role : referenceRole, group,
              {querySet, beginningOfPassWriteIndex:query++, endOfPassWriteIndex:query++});
            if (cohort === 0) capture(role + '-' + phase + '.bin', target(9), 8);
          }
          order.push({cohort, role, referenceRole, firstQuery});
        }
      }
      assert.equal(query, 192);
      const resolve = buffer(query*8, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
      const timestamps = buffer(query*8, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
      encoder.resolveQuerySet(querySet, 0, query, resolve, 0); encoder.copyBufferToBuffer(resolve, 0, timestamps, 0, query*8); reads['timestamps.bin'] = timestamps;
      device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
      const raw = {};
      for (const [name, read] of Object.entries(reads)) {
        await read.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
        raw[name] = bytes; await save(name, bytes);
      }
      assert.deepEqual(raw['hit.bin'], await archived('hit.bin'));
      for (const role of roles.slice(1)) {
        assert.deepEqual(raw[role+'-before.bin'], raw[role+'-after.bin']);
        assert.notDeepEqual(raw[role+'-before.bin'], raw[role+'-variant.bin']);
        for (const phase of ['before', 'variant', 'after']) {
          const bytes = raw[role+'-'+phase+'.bin'];
          for (let i = 0; i < bytes.length; i += 2) assert.ok(Number.isFinite(decodeHalf(bytes.readUInt16LE(i))));
        }
      }
      const times = new BigUint64Array(raw['timestamps.bin'].buffer, raw['timestamps.bin'].byteOffset, query);
      const ms = i => {assert.ok(times[i+1] > times[i]); return Number(times[i+1] - times[i])/1e6/128;};
      const pairs = order.map(({role, cohort, referenceRole, firstQuery:q}) => ({role, cohort, referenceRole, beforeMs:ms(q), variantMs:ms(q+2), afterMs:ms(q+4)}));
      assert.equal(await device.popErrorScope(), null); scoped = false; assert.deepEqual(errors, []);
      return {executionPassed:true, selectedRevision:revision, width:W, height:H, dispatchesPerTimedSpan:128, compileMs, pairs, summaries:summarizeIndirectCostPairs(pairs), errors,
        ordinaryAccepted:false, performanceAccepted:false,
        scope:'Controlled warmed actual-house indirect ablations, not production full-frame or optimization acceptance. Flat radiance changes quality; fake misses also remove hit shading, visibility, direction work and compiler dead code.'};
    } finally {
      const cleanup = []; try {await device.queue.onSubmittedWorkDone();} catch (e) {cleanup.push(e);}
      if (scoped) try {const error = await device.popErrorScope(); if (error) cleanup.push(Error(error.message));} catch (e) {cleanup.push(e);}
      for (const resource of owned.reverse()) try {resource.destroy();} catch (e) {cleanup.push(e);}
      closing = true; device.destroy(); await lost; device.removeEventListener('uncapturederror', listener);
      if (cleanup.length) throw new AggregateError(cleanup, 'Indirect cost cleanup');
    }
  });
  await save('report.json', JSON.stringify({...result, pins}, null, 2));
  console.log(JSON.stringify({revision, summaries:result.summaries.map(({role, stablePairs, timingAccepted, medianRatio}) => ({role, stablePairs, timingAccepted, medianRatio}))}));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));

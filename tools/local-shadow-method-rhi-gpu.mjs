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
import { profilePassLabels } from './helpers/profile-pass-labels.mjs';
import { createLocalShadowMethodRhiPair } from './helpers/local-shadow-method-rhi-pair.mjs';
import { createOutputHdrCapture } from './helpers/output-hdr-capture.mjs';
import { buildLocalVisibilityLoopSource } from '../shaders/webgpu/local-visibility-loop-source.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const sequence = ['reference', 'candidate', 'candidate', 'reference', 'reference', 'candidate'];
assert.ok(process.env.AIR_LOCAL_SHADOW_ALL_METHODS===undefined||['0','1'].includes(process.env.AIR_LOCAL_SHADOW_ALL_METHODS));
assert.ok(process.env.AIR_LOCAL_SHADOW_PROFILE===undefined||['0','1'].includes(process.env.AIR_LOCAL_SHADOW_PROFILE));
const profileRun=process.env.AIR_LOCAL_SHADOW_PROFILE==='1';
assert.ok(process.env.AIR_LOCAL_SHADOW_ONE_RHI===undefined||['0','1'].includes(process.env.AIR_LOCAL_SHADOW_ONE_RHI));
const sameRhi=process.env.AIR_LOCAL_SHADOW_ONE_RHI==='1';
assert.ok(!sameRhi||!profileRun,'Same-RHI cost comparison must be uninstrumented');
assert.ok(process.env.AIR_CHARACTER_SHADOW_PACKED_READ===undefined||['0','1'].includes(process.env.AIR_CHARACTER_SHADOW_PACKED_READ));
const packedRead=process.env.AIR_CHARACTER_SHADOW_PACKED_READ==='1';
assert.ok(!packedRead||sameRhi,'Packed character reads require same-resource QA');
const packedReadBuilder=packedRead?(await import('../shaders/webgpu/character-shadow-packed-read.mjs')).buildCharacterShadowPackedRead:null;
assert.ok(process.env.AIR_CHARACTER_ROOT_UNIFORM===undefined||['0','1'].includes(process.env.AIR_CHARACTER_ROOT_UNIFORM));
const rootUniform=process.env.AIR_CHARACTER_ROOT_UNIFORM==='1';
assert.ok(!rootUniform||(sameRhi&&!packedRead),'Root uniform requires exclusive same-RHI QA');
const rootBuilder=rootUniform?(await import('../shaders/webgpu/character-root-uniform.mjs')).buildCharacterRootUniform:null;
assert.ok(process.env.AIR_LOCAL_VISIBILITY_LOOP_RHI===undefined||['0','1'].includes(process.env.AIR_LOCAL_VISIBILITY_LOOP_RHI));
const visibilityLoop=process.env.AIR_LOCAL_VISIBILITY_LOOP_RHI==='1';
assert.ok(!visibilityLoop||sameRhi&&!rootUniform&&!packedRead&&!profileRun,'Visibility loop requires isolated same-RHI cost mode');
assert.ok(process.env.AIR_LOCAL_SHADOW_PIPELINE_LABELS===undefined||['0','1'].includes(process.env.AIR_LOCAL_SHADOW_PIPELINE_LABELS));
const pipelineProfile=process.env.AIR_LOCAL_SHADOW_PIPELINE_LABELS==='1';
assert.ok(!pipelineProfile||profileRun,'Pipeline labels require profile mode');
const allMethods=sameRhi||profileRun||process.env.AIR_LOCAL_SHADOW_ALL_METHODS==='1';
const cases = (allMethods?[3,0,2,2.5]:[3]).flatMap(mode => [0, 1].map(pose => ({ mode, pose })));

async function run(dawn, output, root) {
  await mkdir(output); const pins = {};
  const save = async (name, value) => {
    const data = typeof value === 'string' ? Buffer.from(value) : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(JSON.stringify(value, null, 2) + '\n');
    await writeFile(join(output, name), data, { flag: 'wx' }); pins[name] = { bytes: data.length, sha256: sha(data) };
  };
  const fixture = await createLabCharacterRhiInput(root), textures = createHeadlessLocalTextures(root);
  const hdr=visibilityLoop?createOutputHdrCapture({save}):null;
  const drawStates = fixture.poses.map((_, index) => fixture.drawState(index));
  await save('input-metadata.json', fixture.metadata); await save('frame.json', fixture.frame); await save('view.json', fixture.view);
  for (const path of ['tools/local-shadow-method-rhi-gpu.mjs', 'tools/helpers/lab-character-rhi-input.mjs',
    'tools/helpers/headless-local-textures.mjs', 'tools/helpers/character-visibility-reference.mjs',
    'tools/helpers/local-shadow-method-rhi-pair.mjs'])
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  if(packedRead)await save('source-character-shadow-packed-read.mjs',await readFile(new URL('../shaders/webgpu/character-shadow-packed-read.mjs',import.meta.url)));
  if(rootUniform)await save('source-character-root-uniform.mjs',await readFile(new URL('../shaders/webgpu/character-root-uniform.mjs',import.meta.url)));
  if(visibilityLoop)for(const path of ['shaders/webgpu/local-visibility-loop-source.mjs','tools/helpers/output-hdr-capture.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12',...(profileRun?['enable-dawn-features=use_user_defined_labels_in_backend']:[])]), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const budget = createRetainedResourceBudget({ limitBytes: 2 * 1024 ** 3 });
    const errors = [], warnings = [], events = [], owners = [], samples = [], cohorts = [];
    const moduleHashes = new Set(), modules = [], moduleWrites = [];
    const moduleSources=new WeakMap(),pipelineLabels=new WeakMap(),pipelineRecords=[];
    const characterBindings=[];let characterAdmission=null;
    const layouts=new WeakMap(),rootGroups=new WeakMap(),pipelineRootLayouts=new WeakMap(),rootWrites=[];
    const counts = { buffers: 0, textures: 0, externalUploads: 0 };
    let rawDevice, device, descriptor, lease, cache, host, closing = false, failure, localPair=null;
    let physicalRequests = 0, borrowedReturns = 0, submitted = 0, activeFlags = null;
    let profileRole='preparation';
    const port = { getPreferredCanvasFormat: () => 'rgba8unorm', async requestAdapter() {
      return { features: adapter.features, limits: adapter.limits, info: adapter.info, async requestDevice(desc) {
        assert.equal(desc.requiredLimits?.maxStorageBuffersPerShaderStage ?? 8, 8);
        if (device) { assert.equal(JSON.stringify(desc), descriptor); borrowedReturns++; return device; }
        descriptor = JSON.stringify(desc); physicalRequests++; rawDevice = await adapter.requestDevice(desc);
        rawDevice.addEventListener('uncapturederror', e => errors.push(e.error.message));
        rawDevice.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
        const queue = new Proxy(rawDevice.queue, { get(q, key) {
          if(key==='writeBuffer'&&rootUniform)return (buffer,offset,data,...rest)=>{
            if(data.byteLength===fixture.poses[0].packet.data.byteLength&&offset>0)rootWrites.push({buffer,offset});
            return q.writeBuffer(buffer,offset,data,...rest);
          };
          if (key === 'copyExternalImageToTexture') return (source, destination, size) => {
            counts.externalUploads++; textures.copyExternal(q, source, destination, size);
          };
          const value = q[key]; return typeof value === 'function' ? value.bind(q) : value;
        } });
        device = new Proxy(rawDevice, { get(d, key) {
          if (key === 'queue') return queue;
          if(key==='createPipelineLayout'&&rootUniform)return desc=>{
            const layout=d.createPipelineLayout(desc);layouts.set(layout,[...desc.bindGroupLayouts]);return layout;
          };
          if(key==='createBindGroup'&&(packedRead||rootUniform||hdr))return desc=>{
            const entries=desc.entries;
            if((packedRead||rootUniform)&&entries.some(e=>e.binding===18&&e.resource?.buffer)&&entries.some(e=>e.binding===12&&e.resource?.buffer)){
              const binding=entries.find(e=>e.binding===7);assert.ok(binding?.resource?.buffer,'Actual scene character binding required');
              const r=binding.resource,offset=r.offset??0,size=r.size??r.buffer.size-offset;
              assert.ok(Number.isSafeInteger(size)&&size>=16&&size%16===0&&offset%16===0,'Packed view admission');
              characterBindings.push({buffer:r.buffer,offset,size});
            }
            const group=d.createBindGroup(desc);hdr?.group(group,desc);return group;
          };
          if (key === 'createCommandEncoder' && (profileRun||sameRhi))return descriptor=>{
            let encoder=d.createCommandEncoder(descriptor);
            if(profileRun)encoder=profilePassLabels(encoder,profileRole,pipelineProfile?pipeline=>pipelineLabels.get(pipeline)??null:null);
            if(localPair)encoder=localPair.interceptEncoder(encoder);
            return hdr?hdr.interceptEncoder(encoder):encoder;
          };
          if (key === 'createComputePipelineAsync' && (pipelineProfile||sameRhi)) return async desc=>{
            const pipeline=await d.createComputePipelineAsync(desc),sourceSha256=moduleSources.get(desc.compute.module);
            if(rootUniform)pipelineRootLayouts.set(pipeline,desc.layout);
            assert.ok(sourceSha256,'Actual compute shader provenance required');
            if(pipelineProfile){const id='p'+pipelineRecords.length;
              pipelineRecords.push({id,sourceSha256,entryPoint:desc.compute.entryPoint,constants:desc.compute.constants??{}});
              pipelineLabels.set(pipeline,id);}
            localPair?.pipeline(pipeline,desc);return pipeline;
          };
          if (key === 'createShaderModule') return desc => {
            const hash = sha(desc.code);
            if (!moduleHashes.has(hash)) {
              moduleHashes.add(hash); const name = 'module-' + hash + '.wgsl';
              modules.push({ name, sha256: hash }); moduleWrites.push(save(name, desc.code));
            }
            const module=d.createShaderModule(desc);moduleSources.set(module,hash);localPair?.module(module,desc);return module;
          };
          if (key === 'createTexture' || key === 'createBuffer') return desc => {
            counts[key === 'createTexture' ? 'textures' : 'buffers']++;
            // Readback is outside timed frames; no extra shader or query is injected.
            let actual = key === 'createBuffer' && desc.label === 'specular-query-flags'
              ? { ...desc, usage: desc.usage | GPUBufferUsage.COPY_SRC } : desc;
            // QA-only fixed scene allocation; actual binding and uploads are checked below.
            if(rootUniform&&key==='createBuffer'&&desc.size===17302272)actual={...actual,usage:actual.usage|GPUBufferUsage.UNIFORM};
            const resource = budget.create(value => d[key](value), key === 'createTexture' ? 'texture' : 'buffer', actual);
            if(key==='createTexture')hdr?.texture(resource);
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
      hdr?.beginFrame();
      profileRole=owner.name;
      if(sameRhi&&localPair.getStatus().state==='ready')localPair.selectFrameVariant(owner.name,mode);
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
        await save(name + '.rgba', data); await save(name + '.png', PNG.sync.write({ width: 1024, height: 640, data }));
        if(hdr)await save(name+'.hdr.json',await hdr.capture(device,name));return data;
      } finally { read.destroy(); }
    }
    async function prepareSetting(owner,setting){
      if(sameRhi)return;
      if(!allMethods||owner.name!=='candidate')return;
      await draw(owner,setting);
      const deadline=performance.now()+180000;
      for(;;){
        const status=owner.rhi.getLocalShadowStatus();
        if(status.state==='error'||status.state==='disposed')throw Error(JSON.stringify(status));
        if(status.state==='prepared'||status.state==='ready'&&status.active===setting.mode)break;
        assert.ok(performance.now()<deadline,'Method preparation deadline');
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      await draw(owner,setting);
      assert.equal(owner.rhi.getLocalShadowStatus().active,setting.mode);
      assert.equal(owner.rhi.getLocalShadowStatus().state,'ready');
    }
    try {
      host = await loadHeadlessRhiHost({ gpu: port, sourceRoot: root, extraIifeFiles: visibilityLoop?[]:['shaders/webgpu/local-shadow-method.js'], globals: { ...api.globals, ...textures,
        console: { ...console, warn(...args) { warnings.push(args.map(String).join(' ')); } },
        performance, URLSearchParams, AbortController, URL, Blob, Response, setTimeout, clearTimeout,
        location: { search: '?framePerf=1&gpuPassPerf=1', hostname: 'localhost' } } });
      host.window.EngineFramePerf = { setGpuTimingCapability() {}, noteGpuSample(value) { samples.push(value); } };
      if(sameRhi)localPair=createLocalShadowMethodRhiPair({save,reuseEquivalentSource:visibilityLoop,specialize:(source,method,entryPoint)=>{
        if(visibilityLoop)return buildLocalVisibilityLoopSource(source,host.window.EngineWgslModuleSelector.functionRange);
        const code=host.window.EngineLocalShadowMethod.specialize(source,method,entryPoint);
        if(rootUniform){assert.ok(characterAdmission,'Actual root binding required');
          return rootBuilder(code,{entryPoint,rootFloatBase:characterAdmission.rootFloatBase,
            selector:host.window.EngineWgslModuleSelector,canonicalCharacterSource:host.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL()});}
        if(!packedRead)return code;
        assert.ok(characterAdmission,'Actual character binding admission required before shader preparation');
        return packedReadBuilder(code,{entryPoint,storageBytes:characterAdmission.storageBytes,
          selector:host.window.EngineWgslModuleSelector,
          canonicalCharacterSource:host.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL()});
      },...(rootUniform?{
        prepareDescriptor({device,descriptor}){
          const groups=layouts.get(descriptor.layout);assert.ok(groups&&groups.length===3,'Exact groups0/1/2 required');
          const rootLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',minBindingSize:32}}]});
          const layout=device.createPipelineLayout({bindGroupLayouts:[...groups,rootLayout]});
          const first=characterBindings[0],group=device.createBindGroup({layout:rootLayout,entries:[{binding:0,resource:{buffer:first.buffer,offset:characterAdmission.rootByteOffset,size:32}}]});
          rootGroups.set(layout,group);return {...descriptor,layout};
        },bindCandidate({pass,pipeline}){
          const group=rootGroups.get(pipelineRootLayouts.get(pipeline));assert.ok(group);pass.setBindGroup(3,group);
        }
      }:{} )});
      cache = host.window.EngineWebGPUPipelineCache.create();
      lease = createRetainedPairLeaseHost({ factory: host.window.EngineWebGPUDeviceSession, cache });
      host.window.EngineWebGPUDeviceSession = lease;
      await save('renderer-sources.json', host.provenance);
      for (const name of sameRhi?['reference']:['reference', 'candidate']) {
        lease.select(name); const surface = canvas(name);
        const rhi = await host.create(surface, { maxSpheres: 32, primaryTransmission: false, primaryWater: false,
          worldGeometry: false, orbitalGeometry: false, globalRelief: false, cloudTransport: false,
          ...(visibilityLoop?{}:{localShadowMethod: name === 'candidate' ? 3 : null}),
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
      if(!sameRhi)lease.assertSharedDevice();assert.equal(physicalRequests,1);assert.equal(borrowedReturns,sameRhi?0:1);
      await Promise.all(moduleWrites);
      assert.equal(cache.snapshot(device).pending, 0); assert.deepEqual(warnings, []);
      await draw(owners[0]); const on = await capture(owners[0], 'actor-on');
      await draw(owners[0], { actor: false }); const off = await capture(owners[0], 'actor-off');
      await draw(owners[0], { shadow: false }); const noShadow = await capture(owners[0], 'shadow-off');
      const difference = (a, b) => { let count = 0; for (let p = 0; p < a.length; p += 4)
        if (a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2]) count++; return count; };
      const witness = { actorPixels: difference(on, off), shadowPixels: difference(on, noShadow) };
      assert.ok(witness.actorPixels > 100); assert.ok(witness.shadowPixels > 0);
      if(sameRhi){
        if(packedRead||rootUniform){
          assert.ok(characterBindings.length>0,'Observed scene binding7 required');
          const first=characterBindings[0];assert.ok(characterBindings.every(r=>r.buffer===first.buffer&&r.offset===first.offset&&r.size===first.size));
          characterAdmission={binding:7,storageBytes:first.size,offset:first.offset,distinctBuffers:1};
          if(rootUniform){
            assert.ok(first.buffer.usage&GPUBufferUsage.UNIFORM);assert.ok(rootWrites.length>0);
            assert.ok(rootWrites.every(w=>w.buffer===first.buffer&&w.offset===rootWrites[0].offset));
            const rootByteOffset=rootWrites[0].offset;
            assert.equal(rootByteOffset%rawDevice.limits.minUniformBufferOffsetAlignment,0);
            assert.ok(rootByteOffset>=first.offset&&rootByteOffset+32<=first.offset+first.size);
            Object.assign(characterAdmission,{rootByteOffset,rootFloatBase:(rootByteOffset-first.offset)/4});
          }
          await save(rootUniform?'root-character-admission.json':'packed-character-admission.json',characterAdmission);
        }
        await localPair.prepare(device,[3,0,2,2.5]);
        assert.equal(localPair.getStatus().affectedPipelines,2);
        owners.push({...owners[0],name:'candidate'});
      }
      await draw(owners[1]); await Promise.all(moduleWrites);
      assert.equal(cache.snapshot(device).pending,0,'Finish candidate warmup before paired timing');
      if(profileRun){
        const setting={mode:2,pose:1};
        for(const owner of owners){await prepareSetting(owner,setting);for(let i=0;i<12;i++)await draw(owner,setting);}
        await Promise.all(moduleWrites);
        if(pipelineProfile)await save('profile-pipelines.json',pipelineRecords);
        await save('profile-ready.json',{pid:process.pid,setting,scope:'Instrumented diagnostic only; no ordinary cost acceptance'});
        const stop=performance.now()+20000,start=samples.length;
        while(performance.now()<stop)for(const owner of owners)await draw(owner,setting);
        const images=[];
        for(const owner of owners){await draw(owner,setting);images.push(await capture(owner,'profile-'+owner.name));}
        assert.ok(images[0].equals(images[1]),'Profile mode final image equality');
        await save('profile-report.json',{diagnosticOnly:true,setting,frames:samples.length-start,modules,
          methodStatuses:owners.map(owner=>({name:owner.name,status:owner.rhi.getLocalShadowStatus()})),
          errors,warnings,scope:'Nsight target only; timing under instrumentation is not ordinary FPS or acceptance'});
        return;
      }
      for (const [index, name] of sequence.entries()) {
        const owner = owners.find(o => o.name === name), states = [];
        for (const [stateIndex, setting] of cases.entries()) {
          await prepareSetting(owner,setting);
          const start = samples.length, cpu = [];
          for (let frame = 0; frame < 40; frame++) { const timing = await draw(owner, setting); if (frame >= 12) cpu.push(timing); }
          const image = `cohort${index}-state${stateIndex}`; await capture(owner, image);
          states.push({ ...setting, stateIndex, gpu: samples.slice(start), cpu, uniforms: owner.rhi.getEncodedViewUniforms(), image });
        }
        cohorts.push({ index, owner: name, ready: owner.ready, states });
        await save('cohort-' + index + '.json', cohorts.at(-1));
        await writeFile(join(output, 'progress.json'), JSON.stringify({ phase: 'measuring', cohorts: cohorts.length, errors, warnings }));
      }
      await save('report.json', { schema: 1, diagnosticOnly: true, sequence, cases, cohorts, witness, events, errors, warnings,
        modules, candidate: sameRhi?'same-rhi-local-shadow-all-methods':allMethods?'combined-local-shadow-all-methods':'combined-local-shadow-method3',
        device: { physicalRequests, borrowedReturns, storageBuffers: rawDevice.limits.maxStorageBuffersPerShaderStage },
        cache: cache.snapshot(device), lease: lease.snapshot(), budget: budget.snapshot(), assets: textures.snapshot(),
        methodStatuses: owners.map(owner => ({ name: owner.name, status: visibilityLoop
          ? {state:'not-applicable',reason:'Generic runtime-method source; no method bank requested'}
          : owner.rhi.getLocalShadowStatus() })),
        physicalResourceSharing:sameRhi?{rhiIdentity:owners[0].rhi===owners[1].rhi,canvasIdentity:owners[0].canvas===owners[1].canvas,
          rhiCreations:1,packedCharacterRead:packedRead,rootUniform,characterAdmission,...(visibilityLoop?{visibilityLoop:true}:{}),
          viewAndFrameInputs:'same fixture objects; only setting and shader variant vary',pair:localPair.getReport()}:null,
        scope: 'Frozen full Pro RHI method3 local-source specialization, actual lab assets and full raster/BVH astronaut; no browser RAF, wet, gameplay skinning/lifecycle, native or Rocket3FPS acceptance.' });
      assert.deepEqual(errors, []); assert.deepEqual(warnings, []);
    } catch (error) { failure = error; }
    finally {
      closing = true; const failures = [];
      for (const owner of [...new Map(owners.map(o=>[o.rhi,o])).values()].reverse()) { try { await owner.rhi.dispose(); } catch (error) { failures.push(String(error)); } }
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

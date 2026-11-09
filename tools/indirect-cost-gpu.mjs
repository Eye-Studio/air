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
import {createPhaseFactoredSkyBakeWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';
import {createAdmittedSkyFieldConsumerWGSL} from '../shaders/webgpu/admitted-sky-field.mjs';
import {createAdmittedSkyInputPacker} from '../rhi/webgpu-admitted-sky-input.mjs';
import {packSkyRadianceFieldBake} from '../rhi/webgpu-sky-radiance-field.mjs';
import {skyRadianceInputLayoutDescriptor} from '../rhi/webgpu-sky-radiance-input.mjs';
import {createWebGPUSkyIndirect} from '../rhi/webgpu-sky-indirect.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function run([dawn, output, selected, mode = 'ablation']) {
  assert.ok([dawn, output, selected].every(isAbsolute));
  assert.ok(['ablation','field','integrated'].includes(mode));const fieldMode=mode!=='ablation';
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
  const roles = fieldMode?['canonical','admitted-field']:['canonical', 'flat-atmosphere', 'flat-atmosphere-no-secondary'];
  const sources = fieldMode?{canonical,'admitted-field':createAdmittedSkyFieldConsumerWGSL({canonical,
    functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource,bodyRadius:geometry.body_radius})}:
    Object.fromEntries(roles.map(role => [role, createIndirectCostAblation({canonical, role,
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
  let descriptor,qualification,bakeCode;
  if(fieldMode){
    const sky=fixture.skyFixture,near=sky.samples.find(s=>s.name==='doorway-near');
    const anchor=near.worldPosition.map((v,i)=>v+sky.up[i]*8);
    const height=Math.hypot(...anchor.map((v,i)=>v-sky.worldCenter[i]))-geometry.body_radius;
    descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,bodyId:'earth',modelRevision:'sky-component-v1',
      bodyCenter:sky.worldCenter,radius:geometry.body_radius,anchor,east:sky.east,up:sky.up,north:sky.north,
      sunDirection:fixture.sunDirection,sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]};
    qualification={modelRevision:descriptor.modelRevision,bodyId:descriptor.bodyId,radius:descriptor.radius,atmosphereDensity:1,atmosphereThickness:1,
      resolution:[64,32],anchorAltitudeRange:[height-0.001,height+0.001],radiusMeters:32,upOffsetRange:[-8.01,8.01],sunElevationRange:[2,89]};
    bakeCode=createPhaseFactoredSkyBakeWGSL({canonical,functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource});
    await save('bake.wgsl',bakeCode);await save('descriptor.json',JSON.stringify(descriptor));await save('qualification.json',JSON.stringify(qualification));
    for(const path of ['shaders/webgpu/phase-factored-sky-field.mjs','shaders/webgpu/admitted-sky-field.mjs',
      'rhi/webgpu-admitted-sky-input.mjs','engine/render/sky-field-admission.mjs'])
      await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  }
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
    const owned = [], errors = []; let closing = false, scoped = false, integratedOwner=null;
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
      const fieldLayout=fieldMode?device.createBindGroupLayout(skyRadianceInputLayoutDescriptor()):null;
      const pipelines = {}, compileMs = {};
      for (const [role, source] of Object.entries({trace, ...sources})) {
        const start = performance.now(), module = device.createShaderModule({code:source});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        pipelines[role] = await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0, layouts[role === 'trace' ? 'primary' : 'indirect'],...(role==='admitted-field'?[fieldLayout]:[])]}),
          compute:{module, entryPoint:role === 'trace' ? 'traceMain' : 'indirectMain'}});
        compileMs[role] = performance.now() - start;
      }
      const group0 = (frame,terrainOverride) => {
        const uniform = buffer(frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        return device.createBindGroup({layout:g0, entries:contracts.sceneLayout.map(({binding}) => ({binding,
          resource:binding === 0 ? {buffer:uniform} : binding===16&&terrainOverride ? {buffer:terrainOverride} : storages.has(binding) ? {buffer:storages.get(binding)} : binding === 2 ? sampler : dummyView}))});
      };
      let bakeGroup,bakeScene,fieldGroup,timedBakes=0;
      if(fieldMode){
        const packed=packSkyRadianceFieldBake(descriptor),input=createAdmittedSkyInputPacker({capabilities:{worldGeometry:true,globalRelief:false,cloudTransport:false},qualification});
        const domain=input(descriptor,fixture.renderOrigin,32,true);assert.ok(domain);
        await save('field-frame.bin',Buffer.from(packed.frame.buffer));await save('field-config.bin',Buffer.from(packed.config.buffer));await save('field-domain.bin',Buffer.from(domain.buffer));
        const texture=own(device.createTexture({size:descriptor.resolution,format:'rgba32float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING})),view=texture.createView();
        const domainBuffer=buffer(domain,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        fieldGroup=device.createBindGroup({layout:fieldLayout,entries:[{binding:0,resource:view},{binding:1,resource:{buffer:domainBuffer}}]});
        const layout=device.createBindGroupLayout({entries:[{binding:12,visibility:4,storageTexture:{access:'write-only',format:'rgba32float'}},
          {binding:13,visibility:4,buffer:{type:'uniform',minBindingSize:64}}]});
        const module=device.createShaderModule({code:bakeCode}),start=performance.now();
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipelines.bake=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[g0,layout]}),compute:{module,entryPoint:'bakeHouseSkyField'}});
        compileMs.bake=performance.now()-start;
        const config=buffer(packed.config,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        bakeGroup=device.createBindGroup({layout,entries:[{binding:12,resource:view},{binding:13,resource:{buffer:config}}]});
        bakeScene=group0(packed.frame,buffer(new Float32Array(128),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST));
      }
      const encode = (encoder, role, group, timestamps) => {
        if (role !== 'trace') encoder.copyTextureToTexture({texture:target(4)}, {texture:target(8)}, [W,H]);
        if(fieldMode&&role!=='trace'){
          const repeatCount=timestamps?128:1;
          for(let repeat=0;repeat<repeatCount;repeat++){
            if(role==='admitted-field'){
              const begin=timestamps&&repeat===0?{querySet:timestamps.querySet,beginningOfPassWriteIndex:timestamps.beginningOfPassWriteIndex}:null;
              const bake=encoder.beginComputePass(begin?{timestampWrites:begin}:{});bake.setPipeline(pipelines.bake);bake.setBindGroup(0,bakeScene);bake.setBindGroup(1,bakeGroup);
              bake.dispatchWorkgroups(8,4);bake.end();if(timestamps)timedBakes++;
            }
            const writes=timestamps&&((role==='canonical'&&repeat===0)||repeat===repeatCount-1)?{querySet:timestamps.querySet,
              ...(role==='canonical'&&repeat===0?{beginningOfPassWriteIndex:timestamps.beginningOfPassWriteIndex}:{}),
              ...(repeat===repeatCount-1?{endOfPassWriteIndex:timestamps.endOfPassWriteIndex}:{})}:null;
            const pass=encoder.beginComputePass(writes?{timestampWrites:writes}:{});pass.setPipeline(pipelines[role]);pass.setBindGroup(0,group);pass.setBindGroup(1,groups.indirect);
            if(role==='admitted-field')pass.setBindGroup(2,fieldGroup);pass.dispatchWorkgroups(W/8,H/8);pass.end();
          }return;
        }
        const pass = encoder.beginComputePass(timestamps ? {timestampWrites:timestamps} : {});
        pass.setPipeline(pipelines[role]); pass.setBindGroup(0, group); pass.setBindGroup(1, groups[role === 'trace' ? 'primary' : 'indirect']);
        // Timestamp quantization can erase the tiny destructive control. Batch
        // identical dispatches in timed spans; report amortized throughput only.
        for (let repeat = 0; repeat < (timestamps ? 128 : 1); repeat++) pass.dispatchWorkgroups(W/8, H/8);
        pass.end();
      };
      const initial = group0(fixture.frame), setup = device.createCommandEncoder();
      encode(setup, 'trace', initial); device.queue.submit([setup.finish()]); await device.queue.onSubmittedWorkDone();
      if(mode==='integrated'){
        integratedOwner=createWebGPUSkyIndirect({device,canonical,sceneLayout:g0,indirectLayout:layouts.indirect,
          capabilities:{worldGeometry:true,globalRelief:false,cloudTransport:false},qualification,
          functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource,
          compile:async request=>{
            await save('integrated-'+request.entryPoint+'.wgsl',request.code);
            const module=device.createShaderModule({code:request.code});
            assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
            return device.createComputePipelineAsync({layout:request.layout,compute:{module,entryPoint:request.entryPoint}});
          }});
        await save('source-rhi__webgpu-sky-indirect.mjs',await readFile(new URL('../rhi/webgpu-sky-indirect.mjs',import.meta.url)));
        await integratedOwner.prepare();
        const frame=new Float32Array(fixture.frame);frame[123]=1;const sceneGroup=group0(frame);
        const candidate=device.createCommandEncoder();candidate.copyTextureToTexture({texture:target(4)},{texture:target(8)},[W,H]);
        const request={encoder:candidate,descriptor,renderOrigin:fixture.renderOrigin,maxDistance:32,
          sceneGroup,indirectGroup:groups.indirect,groupsX:W/8,groupsY:H/8};
        assert.equal(integratedOwner.encode({...request,descriptor:{...descriptor,sunEnabled:false}}),false);
        assert.equal(integratedOwner.status().field.allocations,0);
        assert.equal(integratedOwner.encode(request),true);
        const read=buffer(W*H*8,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
        candidate.copyTextureToBuffer({texture:target(9)},{buffer:read,bytesPerRow:W*8},[W,H]);
        device.queue.submit([candidate.finish()]);await integratedOwner.afterSubmit(candidate);
        await read.mapAsync(GPUMapMode.READ);const actual=Buffer.from(read.getMappedRange().slice(0));read.unmap();
        const expected=await readFile(new URL('frame-sky-cost-20261109/admitted-field-variant.bin',evidence));
        assert.deepEqual(actual,expected);await save('integrated-output.bin',actual);await save('integrated-frame.bin',Buffer.from(frame.buffer));
        const before=integratedOwner.status();await integratedOwner.dispose();const after=integratedOwner.status();integratedOwner=null;
        assert.equal(after.field.liveTickets,0);assert.equal(after.field.retirements,1);
        assert.equal(await device.popErrorScope(),null);scoped=false;assert.deepEqual(errors,[]);
        return {executionPassed:true,mode,selectedRevision:revision,width:W,height:H,errors,before,after,
          outputEqual:true,ordinaryAccepted:false,performanceAccepted:false,
          scope:'Actual frame-sky indirect controller shared-kernel dispatch equals retained house image; not ordinary game/native/frame-FPS acceptance.'};
      }
      // Warm both reference workloads; compilation and CPU fences stay untimed.
      for (let batch = 0; batch < 4; batch++) {
        const warm = device.createCommandEncoder();
        for (let i = 0; i < 64; i++) encode(warm, i % 2 ? 'canonical' : roles[1], initial);
        device.queue.submit([warm.finish()]); await device.queue.onSubmittedWorkDone();
      }
      const queryCount=fieldMode?96:192;
      const querySet = own(device.createQuerySet({type:'timestamp', count:queryCount}));
      const encoder = device.createCommandEncoder(), order = [], reads = {}; let query = 0;
      const capture = (name, texture, bytesPerPixel) => {
        const read = buffer(W*H*bytesPerPixel, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
        encoder.copyTextureToBuffer({texture}, {buffer:read, bytesPerRow:W*bytesPerPixel}, [W,H]); reads[name] = read;
      };
      capture('hit.bin', target(0), 16);
      for (let cohort = 0; cohort < 16; cohort++) {
        const frame = fixture.frame; frame[123] = cohort + 1; const group = group0(frame); await save('frame-' + cohort + '.bin', Buffer.from(frame.buffer));
        for (const role of cohort % 2 ? roles.slice(1).reverse() : roles.slice(1)) {
          const referenceRole = fieldMode||role === 'flat-atmosphere' ? 'canonical' : 'flat-atmosphere';
          const firstQuery = query;
          for (const phase of ['before', 'variant', 'after']) {
            encode(encoder, phase === 'variant' ? role : referenceRole, group,
              {querySet, beginningOfPassWriteIndex:query++, endOfPassWriteIndex:query++});
            if (cohort === 0) capture(role + '-' + phase + '.bin', target(9), 8);
          }
          order.push({cohort, role, referenceRole, firstQuery});
        }
      }
      assert.equal(query, queryCount);if(fieldMode)assert.equal(timedBakes,16*128);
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
      let indirectRelativeL1=null;
      if(fieldMode){
        let difference=0,energy=0;const reference=raw['admitted-field-before.bin'],candidate=raw['admitted-field-variant.bin'];
        for(let pixel=0;pixel<W*H;pixel++)for(let c=0;c<3;c++){
          const i=pixel*8+c*2,a=decodeHalf(reference.readUInt16LE(i)),b=decodeHalf(candidate.readUInt16LE(i)),d=decodeHalf(base.readUInt16LE(i));
          difference+=Math.abs(a-b);energy+=Math.abs(a-d);
        }
        assert.ok(energy>0);indirectRelativeL1=difference/energy;assert.ok(indirectRelativeL1<0.01,'Indirect-only image error budget');
      }
      return {executionPassed:true,mode, selectedRevision:revision, width:W, height:H, dispatchesPerTimedSpan:128,timedBakes,indirectRelativeL1, compileMs, pairs,
        summaries:summarizeIndirectCostPairs(pairs,0.05,roles.slice(1)), errors,
        ordinaryAccepted:false, performanceAccepted:false,
        scope:fieldMode?'Actual-house admitted phase-field kernels: a bake precedes EVERY candidate consumer and lies inside each timed span; batched producer+indirect throughput, not full frontend/native/FPS acceptance.':
          'Controlled warmed actual-house indirect ablations, not production full-frame or optimization acceptance. Flat radiance changes quality; fake misses also remove hit shading, visibility, direction work and compiler dead code.'};
    } finally {
      const cleanup = []; try {await device.queue.onSubmittedWorkDone();} catch (e) {cleanup.push(e);}
      if(integratedOwner)try{await integratedOwner.dispose();}catch(e){cleanup.push(e);}
      if (scoped) try {const error = await device.popErrorScope(); if (error) cleanup.push(Error(error.message));} catch (e) {cleanup.push(e);}
      for (const resource of owned.reverse()) try {resource.destroy();} catch (e) {cleanup.push(e);}
      closing = true; device.destroy(); await lost; device.removeEventListener('uncapturederror', listener);
      if (cleanup.length) throw new AggregateError(cleanup, 'Indirect cost cleanup');
    }
  });
  await save('report.json', JSON.stringify({...result, pins}, null, 2));
  console.log(JSON.stringify({revision, summaries:result.summaries?.map(({role, stablePairs, timingAccepted, medianRatio}) => ({role, stablePairs, timingAccepted, medianRatio})),outputEqual:result.outputEqual}));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));

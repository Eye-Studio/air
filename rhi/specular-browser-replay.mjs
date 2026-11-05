import { validateSpecularCapture } from './specular-capture-validation.mjs';
import { createResourceSnapshot } from './gpu-resource-snapshot.mjs';
import { SPECULAR_QUERY_CHANNELS, SPECULAR_RETRY_CHANNELS, summarizeSpecularQueries } from './specular-query-counters.mjs';
import { SOLAR_QUERY_CHANNELS } from './specular-solar-counters.mjs';
import { CHARACTER_QUERY_CHANNELS } from './specular-character-counters.mjs';

const texelBytes = { rgba8unorm: 4, 'rgba8unorm-srgb': 4, rgba16float: 8, rgba32float: 16, r32float: 4 };
function half(word) {
  const sign = word & 0x8000 ? -1 : 1, e = word >>> 10 & 31, f = word & 1023;
  return e === 0 ? sign * f * 2 ** -24 : e === 31 ? f ? NaN : sign * Infinity
    : sign * (1 + f / 1024) * 2 ** (e - 15);
}
export function compareSpecularOutput(actual, expected, width) {
  if (!(actual instanceof Uint8Array) || !(expected instanceof Uint8Array)
    || actual.length !== expected.length || actual.length % 8 || !Number.isSafeInteger(width) || width < 1) throw Error('Full RGBA16F comparison required');
  const a = new DataView(actual.buffer, actual.byteOffset, actual.length);
  const b = new DataView(expected.buffer, expected.byteOffset, expected.length);
  let mismatchedHalfWords = 0, nonfiniteHalfWords = 0, maxAbsoluteError = 0, firstMismatch = null;
  for (let byte = 0; byte < actual.length; byte += 2) {
    const aw = a.getUint16(byte, true), bw = b.getUint16(byte, true);
    if (aw !== bw) {
      mismatchedHalfWords++;
      firstMismatch ??= { x: Math.floor(byte / 8) % width, y: Math.floor(byte / 8 / width), channel: byte / 2 % 4, actual: aw, expected: bw };
    }
    const af = half(aw), bf = half(bw);
    if (!Number.isFinite(af) || !Number.isFinite(bf)) nonfiniteHalfWords++;
    else maxAbsoluteError = Math.max(maxAbsoluteError, Math.abs(af - bf));
  }
  return { exact: mismatchedHalfWords === 0 && nonfiniteHalfWords === 0,
    mismatchedHalfWords, nonfiniteHalfWords, maxAbsoluteError, firstMismatch };
}

/** Diagnostic owner. Caller retains immutable decoded input bytes until close(). */
export async function createSpecularBrowserReplay({ device, capture, onCompile = () => {}, timestamps = false, gpuResidentRestore = false }) {
  validateSpecularCapture(capture);
  if (typeof timestamps !== 'boolean' || timestamps && !device.features?.has('timestamp-query')) throw Error('Explicit supported timestamp capability required');
  if (typeof gpuResidentRestore !== 'boolean') throw Error('Resident restore flag must be boolean');
  const clone = value => JSON.parse(JSON.stringify(value));
  const detach = ({ parts, ...resource }) => ({ ...clone(resource),
    parts: parts.map(({ bytes, ...part }) => ({ ...clone(part), bytes })) });
  const { inputs, output: outputs, ...metadata } = capture;
  capture = { ...clone(metadata), inputs: inputs.map(detach), output: outputs.map(detach) };
  if (capture.transport.passGrouping !== 'grouped' || capture.output[0].descriptor.format !== 'rgba16float'
    || capture.views.some(view => Object.keys(view.descriptor).length)
    || [...capture.inputs, ...capture.output].some(r => r.descriptor.kind === 'buffer' && r.descriptor.offset !== 0)) {
    throw Error('Replay requires grouped/default-view/zero-offset/RGBA16F capture');
  }
  const stages = capture.manifest.stages;
  if (stages.some(stage => JSON.stringify(stage.bindGroups.slice(0, 2)) !== JSON.stringify(stages[0].bindGroups.slice(0, 2)))) throw Error('Captured shared layouts differ');
  const owned = [], resources = new Map(), pipelines = [], groups = [], pipelineLayouts = [], bindLayouts = [], variants = new Map();
  let closed = false, pending = null, scopeOpen = false;
  const destroy = () => { for (const resource of owned.splice(0)) resource.destroy(); resources.clear(); pipelines.length = 0; groups.length = 0; pipelineLayouts.length = 0; bindLayouts.length = 0; variants.clear(); };
  async function popScope() {
    if (!scopeOpen) return;
    scopeOpen = false;
    const error = await device.popErrorScope();
    if (error) throw Error('Specular replay GPU validation: ' + error.message);
  }
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const query = timestamps ? device.createQuerySet({ type: 'timestamp', count: 2 }) : null;
    if (query) owned.push(query);
    const resolved = timestamps ? device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) : null;
    if (resolved) owned.push(resolved);
    for (const resource of [...capture.inputs, ...capture.output]) {
      const d = resource.descriptor;
      if (d.kind === 'buffer') {
        let usage = GPUBufferUsage.COPY_DST | (gpuResidentRestore ? GPUBufferUsage.COPY_SRC : 0);
        for (const stage of stages) for (const [group, layout] of stage.bindGroups.entries()) {
          for (const entry of layout.entries) if (`group${group}:${entry.binding}` === resource.id && entry.buffer) {
            usage |= entry.buffer.type === 'uniform' || entry.buffer.type === undefined ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE;
          }
        }
        if (d.size > device.limits.maxBufferSize) throw Error('Captured buffer exceeds device limit');
        const buffer = device.createBuffer({ label: resource.id, size: d.size, usage });
        owned.push(buffer); resources.set(resource.id, { buffer });
      } else {
        let usage = GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
        for (const stage of stages) for (const [group, layout] of stage.bindGroups.entries()) {
          for (const entry of layout.entries) if (`group${group}:${entry.binding}` === resource.id) {
            if (entry.texture) usage |= GPUTextureUsage.TEXTURE_BINDING;
            if (entry.storageTexture) usage |= GPUTextureUsage.STORAGE_BINDING;
          }
        }
        const texture = device.createTexture({ label: resource.id, size: [d.width, d.height, d.layers],
          dimension: '2d', sampleCount: 1, mipLevelCount: d.mipLevelCount, format: d.format, usage });
        owned.push(texture); resources.set(resource.id, { texture, view: texture.createView() });
      }
    }
    resources.set(capture.sampler.id, { sampler: device.createSampler(capture.sampler.descriptor) });
    const sceneLayout = device.createBindGroupLayout(stages[0].bindGroups[0]);
    const effectsLayout = device.createBindGroupLayout(stages[0].bindGroups[1]);
    function bindGroup(layout, descriptor, index) {
      return device.createBindGroup({ layout, entries: descriptor.entries.map(entry => {
        const id = `group${index}:${entry.binding}`, r = resources.get(id);
        return { binding: entry.binding, resource: r.buffer ? { buffer: r.buffer,
          ...(id === 'group2:1' ? { size: 16 } : {}) } : r.view ?? r.sampler };
      }) });
    }
    const scene = bindGroup(sceneLayout, stages[0].bindGroups[0], 0);
    const effects = bindGroup(effectsLayout, stages[0].bindGroups[1], 1);
    for (const stage of stages) {
      const transportLayout = device.createBindGroupLayout(stage.bindGroups[2]);
      groups.push(bindGroup(transportLayout, stage.bindGroups[2], 2));
      const layouts = [sceneLayout, effectsLayout, transportLayout];
      bindLayouts.push(layouts);
      const layout = device.createPipelineLayout({ bindGroupLayouts: layouts });
      pipelineLayouts.push(layout);
      onCompile({ id: stage.id, state: 'compiling' });
      const start = performance.now();
      const module = device.createShaderModule({ label: stage.id, code: stage.code });
      pipelines.push(await device.createComputePipelineAsync({ label: stage.id, layout,
        compute: { module, entryPoint: stage.entryPoint } }));
      onCompile({ id: stage.id, state: 'ready', milliseconds: performance.now() - start });
    }
    variants.set('reference', { pipelines, workgroupSizes: {} });
    await popScope();
    const output = capture.output[0], expected = output.parts[0].bytes.slice();
    const outputTexture = resources.get(output.id).texture, width = output.descriptor.width;
    const poison = new Uint8Array(expected.length), poisonView = new DataView(poison.buffer);
    for (let byte = 0; byte < poison.length; byte += 2) poisonView.setUint16(byte, 0x7e01, true);
    const canonical = [];
    let poisonTexture = null, zeroTexture = null;
    function copyInput(encoder, input, from, to) {
      if (input.descriptor.kind === 'buffer') encoder.copyBufferToBuffer(from.buffer, 0, to.buffer, 0, input.descriptor.size);
      else for (const part of input.parts) encoder.copyTextureToTexture(
        { texture: from.texture, mipLevel: part.mip, origin: [0,0,part.layer] },
        { texture: to.texture, mipLevel: part.mip, origin: [0,0,part.layer] }, [part.width,part.height,1]);
    }
    function restore(encoder) {
      if (gpuResidentRestore && canonical.length) {
        for (const item of canonical) copyInput(encoder, item.input, item.backup, resources.get(item.input.id));
        return;
      }
      for (const input of capture.inputs) {
        const r = resources.get(input.id);
        for (const part of input.parts) {
          if (r.buffer) device.queue.writeBuffer(r.buffer, 0, part.bytes);
          else device.queue.writeTexture({ texture: r.texture, mipLevel: part.mip, origin: [0, 0, part.layer] }, part.bytes,
            { bytesPerRow: part.width * texelBytes[input.descriptor.format], rowsPerImage: part.height }, [part.width, part.height, 1]);
        }
      }
    }
    if (gpuResidentRestore) {
      device.pushErrorScope('validation'); scopeOpen = true;
      restore();
      const encoder = device.createCommandEncoder({ label:'capture-canonical-gpu-inputs' });
      for (const input of capture.inputs) {
        const d=input.descriptor; let backup;
        if (d.kind==='buffer') {
          backup={ buffer:device.createBuffer({ label:`canonical-${input.id}`,size:d.size,usage:GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST }) };
          owned.push(backup.buffer);
        } else {
          backup={ texture:device.createTexture({ label:`canonical-${input.id}`,size:[d.width,d.height,d.layers],
            format:d.format,dimension:'2d',sampleCount:1,mipLevelCount:d.mipLevelCount,usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST }) };
          owned.push(backup.texture);
        }
        copyInput(encoder,input,resources.get(input.id),backup); canonical.push({input,backup});
      }
      poisonTexture=device.createTexture({ label:'canonical-output-poison',size:[width,output.descriptor.height,1],format:'rgba16float',usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST });
      owned.push(poisonTexture);
      zeroTexture=device.createTexture({ label:'canonical-input-mutation',size:[1,1,1],format:'rgba16float',usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST });
      owned.push(zeroTexture);
      device.queue.writeTexture({texture:poisonTexture},poison,{bytesPerRow:width*8,rowsPerImage:output.descriptor.height},[width,output.descriptor.height,1]);
      device.queue.writeTexture({texture:zeroTexture},new Uint8Array(8),{bytesPerRow:8,rowsPerImage:1},[1,1,1]);
      device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone(); await popScope();
    }
    return Object.freeze({
      compileVariant(name, overrides, workgroupSizes = {}, counterOptions = null) {
        if (closed || pending) return Promise.reject(Error('Replay is closed or busy'));
        if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,40}$/.test(name) || variants.has(name) || !overrides || typeof overrides !== 'object'
          || !Object.keys(overrides).length || Object.entries(overrides).some(([id, code]) => !stages.some(s => s.id === id) || typeof code !== 'string' || !code.trim())) return Promise.reject(Error('Unique variant with known stage sources required'));
        const sources = { ...overrides };
        let counterPlan = null;
        if (counterOptions !== null) {
          const stageIndex = stages.findIndex(stage => stage.id === counterOptions?.stageId);
          const bytes = width * output.descriptor.height * 32;
          const storageCount = stageIndex < 0 ? Infinity : stages[stageIndex].bindGroups
            .flatMap(group => group.entries).filter(entry => ['storage', 'read-only-storage'].includes(entry.buffer?.type)).length;
          if (!counterOptions || Object.keys(counterOptions).sort().join(',') !== 'channels,stageId,wordsPerPixel'
            || stageIndex < 0 || !Object.hasOwn(sources, counterOptions.stageId) || counterOptions.wordsPerPixel !== 8
            || !Array.isArray(counterOptions.channels) || counterOptions.channels.length !== 7
            || new Set(counterOptions.channels).size !== 7
            || !counterOptions.channels.every(value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value))
            || ![SPECULAR_QUERY_CHANNELS, SPECULAR_RETRY_CHANNELS, SOLAR_QUERY_CHANNELS, CHARACTER_QUERY_CHANNELS].some(channels =>
              counterOptions.channels.every((value, index) => value === channels[index]))
            || !(device.limits.maxBindGroups >= 4) || !(device.limits.maxStorageBuffersPerShaderStage > storageCount)
            || !(device.limits.maxStorageBufferBindingSize >= bytes) || !(device.limits.maxBufferSize >= bytes)
            || !Number.isSafeInteger(bytes) || bytes + expected.length + (query ? 16 : 0) > 64 * 1024 * 1024) {
            return Promise.reject(Error('Query counters require a bounded eight-word record and supported fourth bind group'));
          }
          counterPlan = { stageIndex, bytes, channels: [...counterOptions.channels] };
        }
        const declarations = code => [...code.matchAll(/@compute\s+@workgroup_size\(\s*(\d+)(?:\s*,\s*(\d+))?(?:\s*,\s*(\d+))?\s*\)/g)];
        if (!workgroupSizes || typeof workgroupSizes!=='object' || Array.isArray(workgroupSizes)) return Promise.reject(Error('Workgroup size map required'));
        const sizes = {};
        for (const [id, size] of Object.entries(workgroupSizes)) {
          const match = typeof sources[id]==='string' ? declarations(sources[id]) : [];
          if (!Object.hasOwn(sources,id) || !Array.isArray(size) || size.length!==2 || !size.every(v=>Number.isSafeInteger(v)&&v>0)
            || !['maxComputeWorkgroupSizeX','maxComputeWorkgroupSizeY','maxComputeInvocationsPerWorkgroup'].every(key=>Number.isFinite(device.limits[key])&&device.limits[key]>0)
            || size[0]>device.limits.maxComputeWorkgroupSizeX || size[1]>device.limits.maxComputeWorkgroupSizeY
            || size[0]*size[1]>device.limits.maxComputeInvocationsPerWorkgroup || match.length!==1
            || Number(match[0][1])!==size[0] || Number(match[0][2]??1)!==size[1] || Number(match[0][3]??1)!==1) return Promise.reject(Error('Workgroup size/source mismatch or device limit'));
          sizes[id]=[...size];
        }
        for (const [id, source] of Object.entries(sources)) {
          const before=declarations(stages.find(stage=>stage.id===id).code), after=declarations(source);
          if (after.length>1 || before.length===1 && after.length===1
            && [1,2,3].some(i=>Number(before[0][i]??1)!==Number(after[0][i]??1)) && !Object.hasOwn(sizes,id)) {
            return Promise.reject(Error('Changed workgroup declaration requires matching dispatch metadata'));
          }
        }
        const work = Promise.resolve().then(async () => {
          if (closed) throw Error('Replay closed before variant compilation');
          device.pushErrorScope('validation'); scopeOpen = true;
          let counterBuffer = null, published = false;
          try {
            const next = [...pipelines];
            let counterGroup = null, counterLayout = null;
            if (counterPlan) {
              counterBuffer = device.createBuffer({ label: `${name}-query-counters`, size: counterPlan.bytes,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
              counterLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 4,
                buffer: { type: 'storage', minBindingSize: counterPlan.bytes } }] });
              counterGroup = device.createBindGroup({ layout: counterLayout,
                entries: [{ binding: 0, resource: { buffer: counterBuffer } }] });
            }
            for (const [index, stage] of stages.entries()) if (Object.hasOwn(sources, stage.id)) {
              onCompile({ id: stage.id, variant: name, state: 'compiling' });
              const start = performance.now();
              const module = device.createShaderModule({ label: `${name}-${stage.id}`, code: sources[stage.id] });
              const layout = counterPlan?.stageIndex === index
                ? device.createPipelineLayout({ bindGroupLayouts: [...bindLayouts[index], counterLayout] })
                : pipelineLayouts[index];
              next[index] = await device.createComputePipelineAsync({ label: `${name}-${stage.id}`, layout,
                compute: { module, entryPoint: stage.entryPoint } });
              onCompile({ id: stage.id, variant: name, state: 'ready', milliseconds: performance.now() - start });
            }
            await popScope();
            if (closed) throw Error('Replay closed during variant compilation');
            if (counterBuffer) owned.push(counterBuffer);
            variants.set(name, { pipelines:next,workgroupSizes:sizes,
              queryCounters: counterPlan ? { ...counterPlan, buffer: counterBuffer, group: counterGroup } : null });
            published = true;
          } finally {
            if (counterBuffer && !published) counterBuffer.destroy();
            await Promise.allSettled([popScope()]);
          }
        });
        const attempt = work.finally(() => { if (pending === attempt) pending = null; });
        pending = attempt; return attempt;
      },
      compileReceiverQueueVariant(name, plan) {
        if (closed || pending) return Promise.reject(Error('Replay is closed or busy'));
        const index = stages.findIndex(stage => stage.id === plan?.stageId);
        const storageCount = index < 0 ? Infinity : stages[index].bindGroups.flatMap(group => group.entries)
          .filter(entry => ['storage', 'read-only-storage'].includes(entry.buffer?.type)).length;
        if (!/^[a-z][a-z0-9-]{0,40}$/.test(name) || variants.has(name) || !plan
          || index !== 1 || stages.length !== 5 || typeof plan.code !== 'string' || !plan.code.trim()
          || plan.capacity !== capture.transport.plan.capacity || !Number.isSafeInteger(plan.capacity)
          || plan.capacity < 1 || plan.queueBytes !== plan.capacity * 8 || plan.metadataBytes !== 16 || plan.indirectBytes !== 12
          || capture.transport.plan.tiles.some(tile => tile.width * tile.height > plan.capacity)
          || plan.resetEntryPoint !== 'airReceiverReset' || plan.scanEntryPoint !== 'airReceiverScan'
          || plan.finalizeEntryPoint !== 'airReceiverFinalize'
          || !(device.limits.maxBindGroups >= 4) || !(device.limits.maxStorageBuffersPerShaderStage >= storageCount + 2)
          || !(device.limits.maxStorageBufferBindingSize >= plan.queueBytes) || !(device.limits.maxBufferSize >= plan.queueBytes)
          || !(device.limits.maxComputeWorkgroupSizeX >= 64) || !(device.limits.maxComputeWorkgroupSizeY >= 8)
          || !(device.limits.maxComputeInvocationsPerWorkgroup >= 64) || !(device.limits.maxComputeWorkgroupStorageSize >= 1024)) {
          return Promise.reject(Error('Receiver queue source/ABI/capacity/device admission failed'));
        }
        const options = { ...plan };
        const work = Promise.resolve().then(async () => {
          if (closed) throw Error('Replay closed before queue compilation');
          const buffers = []; let published = false;
          device.pushErrorScope('validation'); scopeOpen = true;
          try {
            const metadata = device.createBuffer({label:`${name}-metadata`,size:16,usage:GPUBufferUsage.STORAGE}); buffers.push(metadata);
            const queue = device.createBuffer({label:`${name}-pixels`,size:options.queueBytes,usage:GPUBufferUsage.STORAGE}); buffers.push(queue);
            const indirect = device.createBuffer({label:`${name}-indirect`,size:12,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.INDIRECT}); buffers.push(indirect);
            const entries = buffers.map((buffer,binding) => ({binding,visibility:4,buffer:{type:'storage',minBindingSize:buffer.size}}));
            const mainLayout = device.createBindGroupLayout({entries:entries.slice(0,2)});
            const helperLayout = device.createBindGroupLayout({entries});
            const bind = layout => device.createBindGroup({layout,entries:buffers.slice(0,layout===mainLayout?2:3)
              .map((buffer,binding)=>({binding,resource:{buffer}}))});
            const mainGroup = bind(mainLayout), helperGroup = bind(helperLayout);
            const frameEntry = stages[index].bindGroups[0].entries.find(entry=>entry.binding===0 && entry.buffer?.type==='uniform');
            if (!frameEntry) throw Error('Receiver scan requires captured view uniform binding');
            const frameLayout = device.createBindGroupLayout({entries:[frameEntry]});
            const textureEntry = stages[index].bindGroups[1].entries.find(entry=>entry.binding===0);
            if (!textureEntry) throw Error('Receiver scan requires captured gbufHit0 binding');
            const textureLayout = device.createBindGroupLayout({entries:[textureEntry]});
            const helperGroups = [bindGroup(frameLayout,{entries:[frameEntry]},0),bindGroup(textureLayout,{entries:[textureEntry]},1),groups[index],helperGroup];
            const mainPipelineLayout = device.createPipelineLayout({bindGroupLayouts:[...bindLayouts[index],mainLayout]});
            const helperPipelineLayout = device.createPipelineLayout({bindGroupLayouts:[frameLayout,textureLayout,bindLayouts[index][2],helperLayout]});
            const module = device.createShaderModule({label:`${name}-source`,code:options.code});
            const next = [...pipelines], helpers = {};
            for (const [id,entryPoint] of [['expand',stages[index].entryPoint],['reset',options.resetEntryPoint],['scan',options.scanEntryPoint],['finalize',options.finalizeEntryPoint]]) {
              const start = performance.now(); onCompile({id,variant:name,state:'compiling'});
              const pipeline = await device.createComputePipelineAsync({label:`${name}-${id}`,layout:id==='expand'?mainPipelineLayout:helperPipelineLayout,
                compute:{module,entryPoint}});
              if (id==='expand') next[index]=pipeline; else helpers[id]=pipeline;
              onCompile({id,variant:name,state:'ready',milliseconds:performance.now()-start});
            }
            await popScope(); if (closed) throw Error('Replay closed during queue compilation');
            owned.push(...buffers);
            variants.set(name,{pipelines:next,workgroupSizes:{},receiverQueue:{index,mainGroup,helperGroups,helpers,indirect}});
            published = true;
          } finally {
            if (!published) for (const buffer of buffers) buffer.destroy();
            await Promise.allSettled([popScope()]);
          }
        });
        const attempt = work.finally(()=>{if(pending===attempt)pending=null;});
        pending=attempt; return attempt;
      },
      run({ omitStage = null, mutateLitColor = false, variant = 'reference', omitReceiverStage = null } = {}) {
        if (closed || pending) return Promise.reject(Error('Replay is closed or busy'));
        if (!variants.has(variant)) return Promise.reject(Error('Unknown replay variant'));
        const selected = variants.get(variant);
        if (omitReceiverStage !== null && (!selected.receiverQueue || omitReceiverStage !== 'scan')) return Promise.reject(Error('Unknown receiver queue control'));
        if (omitStage !== null && !stages.some(stage => stage.id === omitStage)) return Promise.reject(Error('Unknown omitted stage'));
        if (typeof mutateLitColor !== 'boolean') return Promise.reject(Error('Mutation flag must be boolean'));
        const work = (async () => {
          let snapshot = null;
          device.pushErrorScope('validation'); scopeOpen = true;
          try {
            const encoder = device.createCommandEncoder({ label: 'exact-captured-specular' });
            restore(encoder);
            if (selected.queryCounters) encoder.clearBuffer(selected.queryCounters.buffer);
            if (mutateLitColor) {
              const input = resources.get('group1:4')?.texture;
              if (!input || input.format !== 'rgba16float') throw Error('Mutation requires litColor RGBA16F');
              if (gpuResidentRestore) encoder.copyTextureToTexture({texture:zeroTexture},{texture:input},[1,1,1]);
              else device.queue.writeTexture({ texture: input }, new Uint8Array(8), { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 1]);
            }
            if (gpuResidentRestore) encoder.copyTextureToTexture({texture:poisonTexture},{texture:outputTexture},[width,output.descriptor.height,1]);
            else device.queue.writeTexture({ texture: outputTexture }, poison,
              { bytesPerRow: width * 8, rowsPerImage: output.descriptor.height }, [width, output.descriptor.height, 1]);
            const pass = encoder.beginComputePass({ label: 'original-grouped-specular', ...(query ? {
              timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {}) });
            try {
              for (const tile of capture.transport.plan.tiles) for (const [index, stage] of stages.entries()) {
                if (stage.id === omitStage) continue;
                const receiver = selected.receiverQueue?.index === index ? selected.receiverQueue : null;
                if (receiver) {
                  for (const helper of ['reset','scan','finalize']) {
                    if (helper===omitReceiverStage) continue;
                    pass.setPipeline(receiver.helpers[helper]);
                    for (const [group,binding] of receiver.helperGroups.entries()) pass.setBindGroup(group,binding,group===2?[tile.dynamicOffset]:[]);
                    pass.dispatchWorkgroups(helper==='scan'?tile.workgroupsX:1,helper==='scan'?tile.workgroupsY:1,1);
                  }
                }
                pass.setPipeline(selected.pipelines[index]); pass.setBindGroup(0, scene); pass.setBindGroup(1, effects);
                pass.setBindGroup(2, groups[index], [tile.dynamicOffset]);
                if (selected.queryCounters?.stageIndex === index) pass.setBindGroup(3, selected.queryCounters.group);
                if (receiver) { pass.setBindGroup(3,receiver.mainGroup); pass.dispatchWorkgroupsIndirect(receiver.indirect,0); pass.setBindGroup(3,null); }
                else {
                  const size=selected.workgroupSizes[stage.id];
                  pass.dispatchWorkgroups(size?Math.ceil(tile.width/size[0]):tile.workgroupsX,
                    size?Math.ceil(tile.height/size[1]):tile.workgroupsY,stage.workgroupsZ);
                }
                if (selected.queryCounters?.stageIndex === index) pass.setBindGroup(3, null);
              }
            } finally { pass.end(); }
            const readbacks = [{ id: output.id, kind: 'texture', texture: outputTexture }];
            if (query) { encoder.resolveQuerySet(query, 0, 2, resolved, 0); readbacks.push({ id: 'replay-timestamps', kind: 'buffer', buffer: resolved, size: 16 }); }
            if (selected.queryCounters) readbacks.push({ id: 'query-counters', kind: 'buffer',
              buffer: selected.queryCounters.buffer, size: selected.queryCounters.bytes });
            snapshot = createResourceSnapshot({ device, resources: readbacks, maxBytes: 64 * 1024 * 1024 });
            snapshot.encode(encoder); device.queue.submit([encoder.finish()]);
            const [mapped, validation] = await Promise.allSettled([snapshot.submitted(), popScope()]);
            if (mapped.status === 'rejected') throw mapped.reason;
            if (validation.status === 'rejected') throw validation.reason;
            if (closed) throw Error('Replay closed during readback');
            const outputBytes = mapped.value[0].parts[0].bytes;
            let gpuMilliseconds = null;
            if (query) {
              const bytes = mapped.value[1].parts[0].bytes;
              const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
              const begin = words.getBigUint64(0, true), end = words.getBigUint64(8, true);
              if (end < begin) throw Error('Invalid GPU timestamp order');
              gpuMilliseconds = Number(end - begin) / 1e6;
            }
            let queryCounters = null;
            if (selected.queryCounters) {
              const bytes = mapped.value.find(resource => resource.id === 'query-counters').parts[0].bytes;
              queryCounters = summarizeSpecularQueries(bytes, width, output.descriptor.height, selected.queryCounters.channels);
            }
            return { ...compareSpecularOutput(outputBytes, expected, width), outputBytes, gpuMilliseconds,
              ...(queryCounters ? { queryCounters, instrumentationOnly: true, performanceComparable: false } : {}) };
          } finally {
            await Promise.allSettled([snapshot?.close(), popScope()]);
          }
        })();
        const attempt = work.finally(() => { if (pending === attempt) pending = null; });
        pending = attempt;
        return attempt;
      },
      runBatch(options = {}) {
        if (closed || pending) return Promise.reject(Error('Replay is closed or busy'));
        if (!options || typeof options !== 'object' || Array.isArray(options)
          || Object.keys(options).some(key => key !== 'iterations')) return Promise.reject(Error('Sustained replay accepts only reference iteration count'));
        const { iterations = 8 } = options;
        if (!query || !gpuResidentRestore) return Promise.reject(Error('Sustained replay requires timestamps and resident restore'));
        if (!Number.isSafeInteger(iterations) || iterations < 2 || iterations > 8) return Promise.reject(Error('Sustained replay requires 2..8 iterations'));
        const frameBytes = Math.ceil(width * 8 / 256) * 256 * output.descriptor.height;
        const budget = 64 * 1024 * 1024;
        if (!Number.isSafeInteger(frameBytes * iterations) || frameBytes > device.limits.maxBufferSize
          || frameBytes * iterations + iterations * 16 > budget) return Promise.reject(Error('Sustained replay readback budget exceeded'));
        const work = (async () => {
          const snapshots = [];
          let batchQuery = null, batchResolved = null, timingSnapshot = null;
          device.pushErrorScope('validation'); scopeOpen = true;
          try {
            batchQuery = device.createQuerySet({ type: 'timestamp', count: iterations * 2 });
            batchResolved = device.createBuffer({ label: 'sustained-timestamps', size: iterations * 16,
              usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
            const encoder = device.createCommandEncoder({ label: 'sustained-captured-reference' });
            for (let frame = 0; frame < iterations; frame++) {
              restore(encoder);
              encoder.copyTextureToTexture({ texture: poisonTexture }, { texture: outputTexture }, [width, output.descriptor.height, 1]);
              const pass = encoder.beginComputePass({ label: `sustained-reference-${frame}`,
                timestampWrites: { querySet: batchQuery, beginningOfPassWriteIndex: frame * 2, endOfPassWriteIndex: frame * 2 + 1 } });
              try {
                for (const tile of capture.transport.plan.tiles) for (const [index, stage] of stages.entries()) {
                  pass.setPipeline(pipelines[index]); pass.setBindGroup(0, scene); pass.setBindGroup(1, effects);
                  pass.setBindGroup(2, groups[index], [tile.dynamicOffset]);
                  pass.dispatchWorkgroups(tile.workgroupsX, tile.workgroupsY, stage.workgroupsZ);
                }
              } finally { pass.end(); }
              // Preserve every frame before the next restore/dispatch, not just the last.
              const snapshot = createResourceSnapshot({ device, resources: [
                { id: output.id, kind: 'texture', texture: outputTexture }], maxBytes: frameBytes });
              snapshots.push(snapshot); snapshot.encode(encoder);
            }
            encoder.resolveQuerySet(batchQuery, 0, iterations * 2, batchResolved, 0);
            timingSnapshot = createResourceSnapshot({ device, resources: [
              { id: 'sustained-timestamps', kind: 'buffer', buffer: batchResolved }], maxBytes: iterations * 16 });
            timingSnapshot.encode(encoder);
            device.queue.submit([encoder.finish()]);
            const results = await Promise.allSettled([
              ...snapshots.map(snapshot => snapshot.submitted()), timingSnapshot.submitted(), popScope()]);
            for (const result of results) if (result.status === 'rejected') throw result.reason;
            if (closed) throw Error('Replay closed during sustained readback');
            const bytes = results[iterations].value[0].parts[0].bytes;
            const times = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const samples = snapshots.map((_, frame) => {
              const begin = times.getBigUint64(frame * 16, true), end = times.getBigUint64(frame * 16 + 8, true);
              if (end <= begin || frame > 0 && begin < times.getBigUint64(frame * 16 - 8, true)) throw Error('Invalid sustained GPU timestamp order');
              return { ...compareSpecularOutput(results[frame].value[0].parts[0].bytes, expected, width),
                gpuMilliseconds: Number(end - begin) / 1e6 };
            });
            return { mode: 'single-submit-reference', iterations, exact: samples.every(sample => sample.exact),
              samples, performanceComparable: false };
          } finally {
            await Promise.allSettled([...snapshots.map(snapshot => snapshot.close()), timingSnapshot?.close(), popScope()]);
            batchResolved?.destroy(); batchQuery?.destroy();
          }
        })();
        const attempt = work.finally(() => { if (pending === attempt) pending = null; });
        pending = attempt; return attempt;
      },
      async close() {
        closed = true;
        if (pending) await Promise.allSettled([pending]);
        destroy();
      },
    });
  } catch (error) {
    await Promise.allSettled([popScope()]); destroy(); throw error;
  }
}

import { validateSpecularCapture } from './specular-capture-validation.mjs';
import { createResourceSnapshot } from './gpu-resource-snapshot.mjs';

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
export async function createSpecularBrowserReplay({ device, capture, onCompile = () => {}, timestamps = false }) {
  validateSpecularCapture(capture);
  if (typeof timestamps !== 'boolean' || timestamps && !device.features?.has('timestamp-query')) throw Error('Explicit supported timestamp capability required');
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
  const owned = [], resources = new Map(), pipelines = [], groups = [], pipelineLayouts = [], variants = new Map();
  let closed = false, pending = null, scopeOpen = false;
  const destroy = () => { for (const resource of owned.splice(0)) resource.destroy(); resources.clear(); pipelines.length = 0; groups.length = 0; pipelineLayouts.length = 0; variants.clear(); };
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
        let usage = GPUBufferUsage.COPY_DST;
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
      const layout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, effectsLayout, transportLayout] });
      pipelineLayouts.push(layout);
      onCompile({ id: stage.id, state: 'compiling' });
      const start = performance.now();
      const module = device.createShaderModule({ label: stage.id, code: stage.code });
      pipelines.push(await device.createComputePipelineAsync({ label: stage.id, layout,
        compute: { module, entryPoint: stage.entryPoint } }));
      onCompile({ id: stage.id, state: 'ready', milliseconds: performance.now() - start });
    }
    variants.set('reference', pipelines);
    await popScope();
    const output = capture.output[0], expected = output.parts[0].bytes.slice();
    const outputTexture = resources.get(output.id).texture, width = output.descriptor.width;
    const poison = new Uint8Array(expected.length), poisonView = new DataView(poison.buffer);
    for (let byte = 0; byte < poison.length; byte += 2) poisonView.setUint16(byte, 0x7e01, true);
    function restore() {
      for (const input of capture.inputs) {
        const r = resources.get(input.id);
        for (const part of input.parts) {
          if (r.buffer) device.queue.writeBuffer(r.buffer, 0, part.bytes);
          else device.queue.writeTexture({ texture: r.texture, mipLevel: part.mip, origin: [0, 0, part.layer] }, part.bytes,
            { bytesPerRow: part.width * texelBytes[input.descriptor.format], rowsPerImage: part.height }, [part.width, part.height, 1]);
        }
      }
    }
    return Object.freeze({
      compileVariant(name, overrides) {
        if (closed || pending) return Promise.reject(Error('Replay is closed or busy'));
        if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,40}$/.test(name) || variants.has(name) || !overrides || typeof overrides !== 'object'
          || !Object.keys(overrides).length || Object.entries(overrides).some(([id, code]) => !stages.some(s => s.id === id) || typeof code !== 'string' || !code.trim())) return Promise.reject(Error('Unique variant with known stage sources required'));
        const sources = { ...overrides };
        const work = Promise.resolve().then(async () => {
          if (closed) throw Error('Replay closed before variant compilation');
          device.pushErrorScope('validation'); scopeOpen = true;
          try {
            const next = [...pipelines];
            for (const [index, stage] of stages.entries()) if (Object.hasOwn(sources, stage.id)) {
              onCompile({ id: stage.id, variant: name, state: 'compiling' });
              const start = performance.now();
              const module = device.createShaderModule({ label: `${name}-${stage.id}`, code: sources[stage.id] });
              next[index] = await device.createComputePipelineAsync({ label: `${name}-${stage.id}`, layout: pipelineLayouts[index],
                compute: { module, entryPoint: stage.entryPoint } });
              onCompile({ id: stage.id, variant: name, state: 'ready', milliseconds: performance.now() - start });
            }
            await popScope();
            if (closed) throw Error('Replay closed during variant compilation');
            variants.set(name, next);
          } finally { await Promise.allSettled([popScope()]); }
        });
        const attempt = work.finally(() => { if (pending === attempt) pending = null; });
        pending = attempt; return attempt;
      },
      run({ omitStage = null, mutateLitColor = false, variant = 'reference' } = {}) {
        if (closed || pending) return Promise.reject(Error('Replay is closed or busy'));
        if (!variants.has(variant)) return Promise.reject(Error('Unknown replay variant'));
        const selected = variants.get(variant);
        if (omitStage !== null && !stages.some(stage => stage.id === omitStage)) return Promise.reject(Error('Unknown omitted stage'));
        if (typeof mutateLitColor !== 'boolean') return Promise.reject(Error('Mutation flag must be boolean'));
        const work = (async () => {
          let snapshot = null;
          device.pushErrorScope('validation'); scopeOpen = true;
          try {
            restore();
            if (mutateLitColor) {
              const input = resources.get('group1:4')?.texture;
              if (!input || input.format !== 'rgba16float') throw Error('Mutation requires litColor RGBA16F');
              device.queue.writeTexture({ texture: input }, new Uint8Array(8), { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 1]);
            }
            device.queue.writeTexture({ texture: outputTexture }, poison,
              { bytesPerRow: width * 8, rowsPerImage: output.descriptor.height }, [width, output.descriptor.height, 1]);
            const encoder = device.createCommandEncoder({ label: 'exact-captured-specular' });
            const pass = encoder.beginComputePass({ label: 'original-grouped-specular', ...(query ? {
              timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {}) });
            try {
              for (const tile of capture.transport.plan.tiles) for (const [index, stage] of stages.entries()) {
                if (stage.id === omitStage) continue;
                pass.setPipeline(selected[index]); pass.setBindGroup(0, scene); pass.setBindGroup(1, effects);
                pass.setBindGroup(2, groups[index], [tile.dynamicOffset]);
                pass.dispatchWorkgroups(tile.workgroupsX, tile.workgroupsY, stage.workgroupsZ);
              }
            } finally { pass.end(); }
            const readbacks = [{ id: output.id, kind: 'texture', texture: outputTexture }];
            if (query) { encoder.resolveQuerySet(query, 0, 2, resolved, 0); readbacks.push({ id: 'replay-timestamps', kind: 'buffer', buffer: resolved, size: 16 }); }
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
            return { ...compareSpecularOutput(outputBytes, expected, width), outputBytes, gpuMilliseconds };
          } finally {
            await Promise.allSettled([snapshot?.close(), popScope()]);
          }
        })();
        const attempt = work.finally(() => { if (pending === attempt) pending = null; });
        pending = attempt;
        return attempt;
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

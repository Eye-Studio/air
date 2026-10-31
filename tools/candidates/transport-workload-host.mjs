import { createTransportWorkloadOwner } from './transport-workload-owner.mjs';

const copySourceGraph = (graph, solar) => ({ manifest: JSON.parse(JSON.stringify(graph.manifest)), files: {
  'specular-prepare.wgsl': graph.files['specular-prepare.wgsl'], 'specular-expand.wgsl': graph.files['specular-expand.wgsl'],
  ...(solar ? { 'specular-lighting.wgsl': graph.files['specular-lighting.wgsl'],
    'specular-solar-lighting.wgsl': graph.files['specular-solar-lighting.wgsl'] } : {}) } });
const methodProxy = (target, methods) => new Proxy(Object.create(null), { get(_object, key) {
  if (Object.hasOwn(methods, key)) return methods[key];
  const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
} });

/** Tools-only overlay. Original shaders and bind-group layouts are unchanged. */
export function installTransportWorkloadHost({ window, document, location, encodeTransportWorkload, extractSpecularTileRays, buildInfo,
  capturePoint = 'after-specularPrepare', summarizeWorkload, captureTerrain = false }) {
  const params = new URLSearchParams(location.search);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || !/^\/ground\//.test(location.pathname)
    || params.get('qa') !== 'planet-shadows' || params.get('gpuStagePerf') !== 'specular'
    || params.get('framePerf') !== '1' || params.get('gpuPassPerf') !== '1') throw Error('Local profiled fixed-scene route required');
  if (typeof encodeTransportWorkload !== 'function' || typeof extractSpecularTileRays !== 'function') throw TypeError('Workload format dependencies');
  if (!['after-specularPrepare', 'after-specularLighting'].includes(capturePoint)
    || capturePoint === 'after-specularLighting' && typeof summarizeWorkload !== 'function') throw TypeError('Capture phase/statistics dependencies');
  const solar = capturePoint === 'after-specularLighting';
  if (typeof captureTerrain !== 'boolean' || captureTerrain && !solar) throw TypeError('Terrain snapshot requires Solar input phase');
  const phaseName = solar ? 'post-Lighting' : 'Prepare';
  const pipelineName = solar ? 'specularLighting' : 'specularPrepare';
  const pipelineSources = new WeakMap(), sceneOwners = new WeakMap();
  let current = null, nextSession = 0, ui = null, latest = null;
  const state = { phase: 'boot', message: `Waiting for actual ${phaseName}`, tileCount: 0 };
  const show = patch => {
    Object.assign(state, patch);
    if (!ui) return;
    ui.status.textContent = JSON.stringify(state, null, 2);
    ui.capture.disabled = !current?.ready || !current?.seenPrepare || current.owner?.pending || state.phase === 'encoding';
    ui.download.disabled = !latest;
  };
  function hook(name, wrap) {
    let value = window[name];
    Object.defineProperty(window, name, { configurable: true, get: () => value, set(next) { value = wrap(next); } });
    if (value) value = wrap(value);
  }
  hook('EngineRayPassManifest', api => ({ ...api, buildSpecularTransportWGSL(...args) {
    const graph = api.buildSpecularTransportWGSL(...args);
    if (current) current.graphs.push(copySourceGraph(graph, solar));
    return graph;
  } }));
  hook('EngineWebGPUUniforms', api => ({ ...api, writeWebGPUUniforms(options) {
    const result = api.writeWebGPUUniforms(options), s = current;
    if (s?.frame) {
      s.frame.uniformWrites++;
      const data = options.uniformData;
      s.uniform = { version: ++s.uniformVersion, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() };
      s.frame.width = options.view.width ?? options.view.resolutionWidth;
      s.frame.height = options.view.height ?? options.view.resolutionHeight;
      s.frame.mono = (options.view.eyeOffsetX ?? 0) === 0;
    }
    return result;
  } }));
  hook('EngineWebGPUSceneBuffers', api => ({ ...api, createWebGPUSceneBuffers(device, options) {
    const s = current;
    const terrainVersions = new WeakMap();
    const queue = captureTerrain ? methodProxy(device.queue, { writeBuffer(buffer, ...args) {
      const result = device.queue.writeBuffer(buffer, ...args);
      const meta = terrainVersions.get(buffer); if (meta) meta.version++;
      return result;
    } }) : null;
    const proxy = methodProxy(device, { createBuffer(descriptor) {
      const terrain = captureTerrain && /^terrain-patch(?:-candidate)?$/.test(descriptor.label || '');
      const buffer = device.createBuffer(terrain || /^global-relief(?:-candidate)?$/.test(descriptor.label || '')
        ? { ...descriptor, usage: descriptor.usage | GPUBufferUsage.COPY_SRC } : descriptor);
      if (terrain) terrainVersions.set(buffer, { version: 0 });
      return buffer;
    }, ...(captureTerrain ? { queue } : {}) });
    const original = api.createWebGPUSceneBuffers(proxy, options);
    const meta = { bytes: 64, version: 0, summary: options.pointTraceSummary === true };
    const owner = methodProxy(original, {
      uploadGlobalRelief(packet) {
        const result = original.uploadGlobalRelief(packet); meta.bytes = packet.byteLength; meta.version++; return result;
      },
      prepareGlobalRelief(packet) {
        const transaction = original.prepareGlobalRelief(packet), previous = meta.bytes;
        return methodProxy(transaction, {
          commit() { const result = transaction.commit(); meta.bytes = packet.byteLength; meta.version++; return result; },
          rollback() { const result = transaction.rollback(); meta.bytes = previous; meta.version++; return result; },
        });
      },
      setScene(...args) { const result = original.setScene(...args); meta.version++; return result; },
    });
    sceneOwners.set(owner, meta);
    if (s) {
      s.device = device;
      s.sceneBuffers = owner;
      s.owner = createTransportWorkloadOwner({ device, getUniforms: () => s.uniform, capturePoint,
        ...(captureTerrain ? { getTerrain: () => {
          const buffer = owner.terrainBuffer, terrain = terrainVersions.get(buffer);
          if (!terrain) throw Error('Active terrain buffer is not owned by this capture facade');
          return { buffer, bytes: buffer.size, version: terrain.version };
        } } : {}),
        getRelief: () => ({ ...meta, buffer: owner.globalReliefBuffer }), onStatus: patch => { if (current === s) show(patch); } });
    }
    return owner;
  } }));
  hook('EngineWebGPUProPipelines', api => ({ ...api, createWebGPUProRenderPipelines(device, options) {
    const s = current, cache = options.pipelineCache;
    if (!cache?.getCompute) return api.createWebGPUProRenderPipelines(device, options);
    const wrapped = methodProxy(cache, { async getCompute(...args) {
      const pipeline = await cache.getCompute(...args);
      pipelineSources.set(pipeline, { code: args[1].code, session: s, sceneBuffers: options.sceneBuffers });
      return pipeline;
    } });
    return api.createWebGPUProRenderPipelines(device, { ...options, pipelineCache: wrapped });
  } }));
  hook('EngineWebGPUGlassTransport', api => ({ ...api, createWebGPUTransport(options) {
    if (options.label !== 'specular') return api.createWebGPUTransport(options);
    const parameterGroups = new WeakMap(); let scratch;
    const device = options.device;
    const proxy = methodProxy(device, { createBuffer(descriptor) {
      const selected = descriptor.label === 'specular-tile-scratch' || descriptor.label === 'specular-tile-parameters';
      const buffer = device.createBuffer(selected ? { ...descriptor, usage: descriptor.usage | GPUBufferUsage.COPY_SRC } : descriptor);
      if (descriptor.label === 'specular-tile-scratch') scratch = buffer;
      return buffer;
    }, createBindGroup(descriptor) {
      const group = device.createBindGroup(descriptor);
      const binding = descriptor.entries.find(e => e.binding === 1);
      if (binding?.resource?.buffer) parameterGroups.set(group, binding.resource.buffer);
      return group;
    } });
    const original = api.createWebGPUTransport({ ...options, device: proxy });
    return methodProxy(original, { encode(encoder, pipelines, scene, effects, width, height, slot) {
      const tag = pipelineSources.get(pipelines[pipelineName]), s = tag?.session;
      const graph = s?.graphs.find(g => g.files[`specular-${solar ? 'lighting' : 'prepare'}.wgsl`] === tag.code
        && g.files['specular-prepare.wgsl'] === pipelineSources.get(pipelines.specularPrepare)?.code
        && g.files['specular-expand.wgsl'] === pipelineSources.get(pipelines.specularExpand)?.code
        && (!solar || g.files['specular-solar-lighting.wgsl'] === pipelineSources.get(pipelines.specularSolarLighting)?.code));
      let tileIndex = 0;
      const wrappedEncoder = methodProxy(encoder, { beginComputePass(descriptor) {
        const pass = encoder.beginComputePass(descriptor);
        if (descriptor?.label !== `specular-stage-${pipelineName}`) return pass;
        let group, offset;
        return methodProxy(pass, { setBindGroup(index, bindGroup, offsets, ...rest) {
          if (index === 2) { group = bindGroup; offset = offsets?.[0] ?? 0; }
          return offsets === undefined && !rest.length ? pass.setBindGroup(index, bindGroup) : pass.setBindGroup(index, bindGroup, offsets, ...rest);
        }, end() {
          pass.end();
          const ordinal = tileIndex++;
          if (!s || current !== s || !s.frame || slot !== 0 || !s.frame.mono) return;
          s.seenPrepare = true;
          if (!s.owner?.pending) return;
          try {
            if (!graph || !sceneOwners.has(tag.sceneBuffers) || tag.sceneBuffers !== s.sceneBuffers) throw Error('Actual pipeline/source owner not matched');
            if (width !== options.targetWidth || height !== options.targetHeight) throw Error('Capture requires full mono target');
            s.owner.encode({ encoder, scratch, parameters: parameterGroups.get(group), dynamicOffset: offset,
              frame: s.frame, graph, tileIndex: ordinal });
          } catch (error) { s.owner.abort(error); }
        } });
      } });
      try { original.encode(wrappedEncoder, pipelines, scene, effects, width, height, slot); }
      catch (error) { s?.owner?.abort(error); throw error; }
      if (s && current === s) {
        if (s.owner?.pending && s.owner.requestedTile >= tileIndex) s.owner.abort(Error(`Tile out of range; available0..${tileIndex - 1}`));
        show({ tileCount: tileIndex });
      }
    } });
  } }));
  hook('EngineWebGPURHI', api => ({ ...api, async createWebGPURHI(...args) {
    if (current) throw Error('Capture overlay requires serialized RHI ownership');
    const s = { id: ++nextSession, graphs: [], uniformVersion: 0, frameSerial: 0, resize: 0, ready: false };
    latest = null;
    current = s;
    let renderer;
    try { renderer = await api.createWebGPURHI(...args); }
    catch (error) { await s.owner?.close(); if (current === s) current = null; throw error; }
    s.ready = true; show({ phase: 'ready', message: `Waiting for first actual ${phaseName} frame` });
    return methodProxy(renderer, {
      beginFrame(...frameArgs) {
        const result = renderer.beginFrame(...frameArgs);
        s.frame = { ownerSession: s.id, serial: ++s.frameSerial, resize: s.resize, uniformWrites: 0, width: 0, height: 0, mono: false };
        return result;
      },
      endFrame(...frameArgs) {
        try { const result = renderer.endFrame(...frameArgs); s.owner?.afterSubmit(s.frame); return result; }
        catch (error) { s.owner?.abort(error); throw error; }
        finally { s.frame = null; }
      },
      resize(...resizeArgs) { s.resize++; s.owner?.abort(Error('Capture viewport resized')); return renderer.resize(...resizeArgs); },
      async dispose(...disposeArgs) {
        try { await s.owner?.close(); return await renderer.dispose(...disposeArgs); }
        finally { if (current === s) { current = null; latest = null; show({ phase: 'closed', message: 'Scene retired' }); } }
      },
    });
  } }));
  document.addEventListener('DOMContentLoaded', () => {
    const panel = document.createElement('aside'); panel.id = 'terrainWorkloadCapture';
    panel.style.cssText = 'position:fixed;right:12px;bottom:90px;z-index:90;background:#111e;color:#fff;padding:10px;font:11px monospace;max-width:450px';
    const label = document.createElement('label'); label.textContent = `Actual ${phaseName} tile `;
    const tile = document.createElement('input'); tile.type = 'number'; tile.value = '0'; tile.min = '0'; tile.setAttribute('aria-label', 'Capture tile index'); label.append(tile);
    const capture = document.createElement('button'); capture.textContent = captureTerrain ? 'Capture atmosphere inputs' : solar ? 'Capture Solar inputs' : 'Capture actual rays';
    const download = document.createElement('button'); download.textContent = captureTerrain ? 'Download atmosphere inputs' : solar ? 'Download Solar inputs' : 'Download ray workload';
    const status = document.createElement('pre'); status.id = 'terrainWorkloadCaptureStatus';
    status.style.cssText = 'max-height:180px;overflow:auto;white-space:pre-wrap';
    capture.addEventListener('click', async () => {
      const s = current;
      try {
        if (!s?.owner || !s.seenPrepare) throw Error(`No actual ${phaseName} frame yet`);
        const snapshot = await s.owner.arm(Number(tile.value));
        if (current !== s) throw Error('Capture scene changed');
        show({ phase: 'encoding' });
        snapshot.metadata.buildInfo = buildInfo;
        const summaryInput = { scratch: snapshot.sections.scratch, tile: snapshot.sections.tile, manifest: snapshot.metadata.manifest };
        const rays = solar ? null : extractSpecularTileRays(summaryInput);
        const solarSummary = solar ? summarizeWorkload(summaryInput) : null;
        const encoded = await encodeTransportWorkload(snapshot);
        if (current !== s) return;
        latest = encoded;
        show({ phase: 'saved', bytes: latest.byteLength,
          ...(solar ? { capturePoint, solarSummary: { counts: solarSummary.counts, scope: solarSummary.scope } }
            : { eligibleRays: rays.rays.length / 8, counts: rays.counts }),
          frameSerial: snapshot.metadata.frameSerial, tileIndex: snapshot.metadata.tileIndex });
      } catch (error) { if (current === s) show({ phase: 'failed', message: String(error.message || error) }); }
    });
    download.addEventListener('click', () => {
      if (!latest) return;
      const url = window.URL.createObjectURL(new Blob([latest], { type: 'application/octet-stream' }));
      const link = document.createElement('a'); link.href = url; link.download = captureTerrain ? 'air-atmosphere-inputs.airatm' : solar ? 'air-solar-leaves.airslf' : 'air-specular-workload.airray'; link.click();
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    });
    panel.append(label, capture, download, status); document.body.append(panel); ui = { status, capture, download }; show({});
  });
  return Object.freeze({ getStatus: () => ({ ...state }) });
}

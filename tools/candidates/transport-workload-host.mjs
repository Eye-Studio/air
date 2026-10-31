import { createTransportWorkloadOwner } from './transport-workload-owner.mjs';

const copySourceGraph = (graph, solar) => ({ manifest: JSON.parse(JSON.stringify(graph.manifest)), files: {
  'specular-prepare.wgsl': graph.files['specular-prepare.wgsl'], 'specular-expand.wgsl': graph.files['specular-expand.wgsl'],
  ...(solar ? { 'specular-lighting.wgsl': graph.files['specular-lighting.wgsl'],
    'specular-solar-lighting.wgsl': graph.files['specular-solar-lighting.wgsl'] } : {}) } });
const methodProxy = (target, methods) => new Proxy(Object.create(null), { get(_object, key) {
  if (Object.hasOwn(methods, key)) return methods[key];
  const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
} });

/** Tools-only overlay; optional explicit Solar comparison never changes layouts. */
export function installTransportWorkloadHost({ window, document, location, encodeTransportWorkload, extractSpecularTileRays, buildInfo,
  capturePoint = 'after-specularPrepare', summarizeWorkload, captureTerrain = false, skyDirectionalGraph = null }) {
  const params = new URLSearchParams(location.search);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || !/^\/ground\//.test(location.pathname)
    || params.get('qa') !== 'planet-shadows' || params.get('gpuStagePerf') !== 'specular'
    || params.get('framePerf') !== '1' || params.get('gpuPassPerf') !== '1') throw Error('Local profiled fixed-scene route required');
  if (typeof encodeTransportWorkload !== 'function' || typeof extractSpecularTileRays !== 'function') throw TypeError('Workload format dependencies');
  if (!['after-specularPrepare', 'after-specularLighting'].includes(capturePoint)
    || capturePoint === 'after-specularLighting' && typeof summarizeWorkload !== 'function') throw TypeError('Capture phase/statistics dependencies');
  const solar = capturePoint === 'after-specularLighting';
  if (typeof captureTerrain !== 'boolean' || captureTerrain && !solar) throw TypeError('Terrain snapshot requires Solar input phase');
  if (skyDirectionalGraph !== null && (typeof skyDirectionalGraph !== 'function' || !solar)) throw TypeError('Solar comparison transform required');
  const phaseName = solar ? 'post-Lighting' : 'Prepare';
  const pipelineName = solar ? 'specularLighting' : 'specularPrepare';
  const pipelineSources = new WeakMap(), sceneOwners = new WeakMap();
  let current = null, nextSession = 0, ui = null, latest = null;
  const state = { phase: 'boot', message: `Waiting for actual ${phaseName}`, tileCount: 0 };
  const show = patch => {
    Object.assign(state, patch);
    if (!ui) return;
    ui.status.textContent = JSON.stringify(state, null, 2);
    ui.capture.disabled = !current?.ready || !current?.seenPrepare || current.owner?.pending || state.phase === 'encoding' || current?.skyEnabled;
    ui.download.disabled = !latest;
    if (ui.skyPrepare) {
      ui.skyPrepare.disabled = !current?.ready || !current?.skyActive || current.skyActive.state !== 'unprepared' || current.owner?.pending;
      ui.skyToggle.disabled = !current?.ready || !current?.skyActive?.candidate || current.owner?.pending;
      ui.skyToggle.textContent = `Directional sky: ${current?.skyEnabled ? 'ON' : 'OFF'}`;
    }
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
      const graph = skyDirectionalGraph && s?.graphs.find(g => g.files['specular-solar-lighting.wgsl'] === args[1].code);
      if (graph && !s.skyRecords.has(pipeline)) {
        const descriptor = { ...args[1] };
        const record = { state: 'unprepared', candidate: null, error: null, async prepare() {
          if (record.state !== 'unprepared' || current !== s || s.retiring) throw Error('Inactive or already prepared comparison');
          record.state = 'compiling'; show({ skyComparison: record.state });
          try {
            const derived = skyDirectionalGraph(copySourceGraph(graph, true));
            const solarFile = 'specular-solar-lighting.wgsl';
            if (JSON.stringify(derived?.manifest) !== JSON.stringify(graph.manifest)
              || typeof derived.files?.[solarFile] !== 'string' || derived.files[solarFile] === graph.files[solarFile]
              || Object.keys(graph.files).some(name => name !== solarFile && derived.files[name] !== graph.files[name]))
              throw Error('Comparison must change only Solar source');
            const candidate = await cache.getCompute(args[0], { ...descriptor, code: derived.files[solarFile] });
            if (current !== s || s.retiring) throw Error('Comparison scene retired');
            record.candidate = candidate; record.state = 'ready';
            show({ skyComparison: 'ready' });
          } catch (error) {
            record.error = String(error?.message ?? error); record.state = 'failed';
            if (current === s && !s.retiring) show({ skyComparison: 'failed', skyComparisonError: record.error });
            throw error;
          }
        } };
        s.skyRecords.set(pipeline, record);
      }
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
      let selected = pipelines;
      if (skyDirectionalGraph && s && current === s && !s.retiring) {
        s.skyActive = s.skyRecords.get(pipelines.specularSolarLighting) ?? null;
        const use = Boolean(s.skyEnabled && s.skyActive?.candidate);
        if (use) selected = { ...pipelines, specularSolarLighting: s.skyActive.candidate };
        show({ skyComparison: s.skyActive?.state ?? 'unavailable', skySelected: s.skyEnabled ? 'directional' : 'canonical',
          skyActual: use ? 'directional' : 'canonical', skyComparisonError: s.skyActive?.error ?? null });
      }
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
      try { original.encode(wrappedEncoder, selected, scene, effects, width, height, slot); }
      catch (error) { s?.owner?.abort(error); throw error; }
      if (s && current === s) {
        if (s.owner?.pending && s.owner.requestedTile >= tileIndex) s.owner.abort(Error(`Tile out of range; available0..${tileIndex - 1}`));
        show({ tileCount: tileIndex });
      }
    } });
  } }));
  hook('EngineWebGPURHI', api => ({ ...api, async createWebGPURHI(...args) {
    if (current) throw Error('Capture overlay requires serialized RHI ownership');
    const s = { id: ++nextSession, graphs: [], uniformVersion: 0, frameSerial: 0, resize: 0, ready: false,
      skyRecords: new WeakMap(), skyEnabled: false, skyActive: null, retiring: false };
    latest = null;
    current = s;
    if (skyDirectionalGraph) show({ skyComparison: 'boot', skySelected: 'canonical', skyActual: 'none', skyComparisonError: null });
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
      dispose(...disposeArgs) {
        if (s.disposePromise) return s.disposePromise;
        s.retiring = true; s.ready = false; s.skyEnabled = false; s.skyActive = null;
        if (current === s) show({ phase: 'closed', message: 'Scene retiring',
          ...(skyDirectionalGraph ? { skyActual: 'none', skySelected: 'canonical', skyComparison: 'closed' } : {}) });
        s.disposePromise = (async () => {
          try { await s.owner?.close(); return await renderer.dispose(...disposeArgs); }
          finally { if (current === s) { current = null; latest = null; show({ phase: 'closed', message: 'Scene retired',
            ...(skyDirectionalGraph ? { skyActual: 'none', skySelected: 'canonical', skyComparison: 'closed' } : {}) }); } }
        })();
        return s.disposePromise;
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
        if (s?.skyEnabled) throw Error('Capture requires canonical Solar selection');
        if (!s?.owner || !s.seenPrepare || s.retiring) throw Error(`No actual ${phaseName} frame yet`);
        const snapshot = await s.owner.arm(Number(tile.value));
        if (current !== s || s.retiring) throw Error('Capture scene changed');
        show({ phase: 'encoding' });
        snapshot.metadata.buildInfo = buildInfo;
        const summaryInput = { scratch: snapshot.sections.scratch, tile: snapshot.sections.tile, manifest: snapshot.metadata.manifest };
        const rays = solar ? null : extractSpecularTileRays(summaryInput);
        const solarSummary = solar ? summarizeWorkload(summaryInput) : null;
        const encoded = await encodeTransportWorkload(snapshot);
        if (current !== s || s.retiring) return;
        latest = encoded;
        show({ phase: 'saved', bytes: latest.byteLength,
          ...(solar ? { capturePoint, solarSummary: { counts: solarSummary.counts, scope: solarSummary.scope } }
            : { eligibleRays: rays.rays.length / 8, counts: rays.counts }),
          frameSerial: snapshot.metadata.frameSerial, tileIndex: snapshot.metadata.tileIndex });
      } catch (error) { if (current === s && !s?.retiring) show({ phase: 'failed', message: String(error?.message ?? error) }); }
    });
    download.addEventListener('click', () => {
      if (!latest) return;
      const url = window.URL.createObjectURL(new Blob([latest], { type: 'application/octet-stream' }));
      const link = document.createElement('a'); link.href = url; link.download = captureTerrain ? 'air-atmosphere-inputs.airatm' : solar ? 'air-solar-leaves.airslf' : 'air-specular-workload.airray'; link.click();
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    });
    panel.append(label, capture, download, status);
    let skyPrepare, skyToggle;
    if (skyDirectionalGraph) {
      skyPrepare = document.createElement('button'); skyPrepare.textContent = 'Prepare directional sky comparison';
      skyToggle = document.createElement('button'); skyToggle.textContent = 'Directional sky: OFF';
      skyPrepare.addEventListener('click', async () => {
        const s = current, record = s?.skyActive;
        if (!record || !s.ready || s.retiring || s.owner?.pending) return;
        try { await record.prepare(); } catch { /* Failure is retained in visible comparison status. */ }
      });
      skyToggle.addEventListener('click', () => {
        const s = current;
        if (!s?.ready || s.retiring || !s.skyActive?.candidate || s.owner?.pending) return;
        s.skyEnabled = !s.skyEnabled; show({ skySelected: s.skyEnabled ? 'directional' : 'canonical' });
      });
      panel.append(skyPrepare, skyToggle);
    }
    document.body.append(panel); ui = { status, capture, download, skyPrepare, skyToggle }; show({});
  });
  return Object.freeze({ getStatus: () => ({ ...state }) });
}

// tools/candidates/transport-workload-owner.mjs
var MAX_CAPTURE_BYTES = 128 * 1024 * 1024;
function createTransportWorkloadOwner({
  device,
  getUniforms,
  getRelief,
  onStatus = () => {
  },
  timeoutMs = 15e3,
  capturePoint = "after-specularPrepare",
  getTerrain = null
}) {
  if (!device || typeof getUniforms !== "function" || typeof getRelief !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3e4 || !["after-specularPrepare", "after-specularLighting"].includes(capturePoint) || getTerrain !== null && (typeof getTerrain !== "function" || capturePoint !== "after-specularLighting")) throw TypeError("Capture owner dependencies");
  let closed = false, request = null, mapping = null;
  const status = (value) => {
    try {
      onStatus(value);
    } catch {
    }
  };
  const destroy = (pending) => {
    for (const b of pending?.buffers || []) b.destroy();
  };
  function fail(error) {
    const pending = request;
    if (!pending) return;
    request = null;
    clearTimeout(pending.timer);
    pending.cancelled = true;
    destroy(pending);
    pending.reject(error);
    status({ phase: "failed", message: String(error?.message ?? error) });
  }
  device.lost?.then((info) => {
    if (request) fail(Error(`Capture device lost: ${info.reason || "unknown"}`));
  });
  function arm(tileIndex) {
    if (closed || request) throw Error("Capture owner closed or busy");
    if (!Number.isSafeInteger(tileIndex) || tileIndex < 0 || tileIndex > 65535) throw RangeError("Capture tile index");
    let resolve, reject;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    promise.catch(() => {
    });
    request = { tileIndex, resolve, reject, promise, buffers: [], cancelled: false };
    request.timer = setTimeout(() => fail(Error("Capture request timeout")), timeoutMs);
    status({ phase: "armed", tileIndex });
    return promise;
  }
  function encode({ encoder, scratch, parameters, dynamicOffset, frame, graph, tileIndex }) {
    const pending = request;
    if (!pending || pending.encoded || tileIndex !== pending.tileIndex) return false;
    const uniform = getUniforms(), relief = getRelief(), terrain = getTerrain?.();
    if (!frame || frame.uniformWrites !== 1 || !uniform || !relief || relief.summary) throw Error("Capture requires one raw mono scene generation");
    if (![frame.ownerSession, frame.serial, frame.width, frame.height].every((n) => Number.isSafeInteger(n) && n > 0) || !Number.isSafeInteger(frame.resize) || frame.resize < 0) throw Error("Capture frame metadata");
    const sizes = [scratch.size, 16, relief.bytes];
    if (getTerrain) {
      if (!terrain?.buffer || !Number.isSafeInteger(terrain.bytes) || terrain.bytes < 4 || terrain.bytes > 16 * 1024 * 1024 || terrain.bytes !== terrain.buffer.size || terrain.bytes % 4 || !Number.isSafeInteger(terrain.version) || terrain.version < 0 || terrain.version > 4294967295) {
        throw RangeError("Capture requires complete bounded terrain storage and generation");
      }
      sizes.push(terrain.bytes);
    }
    if (!Number.isSafeInteger(sizes[0]) || sizes[0] <= 0 || sizes[0] > 32 * 1024 * 1024 || !Number.isSafeInteger(sizes[2]) || sizes[2] < 64 || sizes[2] > 80 * 1024 * 1024 || sizes[2] > relief.buffer.size || sizes.some((n) => n % 4) || sizes.reduce((a, b) => a + b, 0) > MAX_CAPTURE_BYTES || !(uniform.bytes instanceof Uint8Array) || uniform.bytes.length > 65536 || !uniform.bytes.length || !Number.isSafeInteger(dynamicOffset) || dynamicOffset < 0 || dynamicOffset + 16 > parameters.size) throw RangeError("Capture byte/offset budget");
    if (graph?.manifest?.recordType !== "SpecularCompactPixel" || graph.manifest.bytesPerPixel !== 384 || graph.manifest.primaryWater !== false || !graph.manifest.tileABI) throw Error("Capture requires dry compact Specular ABI");
    if (capturePoint === "after-specularLighting" && ["specular-lighting.wgsl", "specular-solar-lighting.wgsl"].some((name) => typeof graph.files?.[name] !== "string" || !graph.files[name].length)) throw Error("Solar input source graph required");
    try {
      const files = {
        prepare: "specular-prepare.wgsl",
        expand: "specular-expand.wgsl",
        ...capturePoint === "after-specularLighting" ? { lighting: "specular-lighting.wgsl", solar: "specular-solar-lighting.wgsl" } : {}
      };
      const sources = {};
      for (const [name, file] of Object.entries(files)) {
        if (typeof graph.files?.[file] !== "string" || !graph.files[file].length) throw Error("Capture source graph missing " + file);
        sources[name] = new TextEncoder().encode(graph.files[file]);
        if (sources[name].length > 2 * 1024 * 1024) throw RangeError("Capture source budget");
      }
      const total = sizes.reduce((a, b) => a + b, 0) + uniform.bytes.length + Object.values(sources).reduce((n, bytes) => n + bytes.length, 0);
      if (total > MAX_CAPTURE_BYTES - 128 * 1024) throw RangeError("Capture total body/source budget");
      const manifest = JSON.parse(JSON.stringify(graph.manifest));
      for (const size of sizes) pending.buffers.push(device.createBuffer({
        label: "transport-workload-readback",
        size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
      }));
      encoder.copyBufferToBuffer(scratch, 0, pending.buffers[0], 0, sizes[0]);
      encoder.copyBufferToBuffer(parameters, dynamicOffset, pending.buffers[1], 0, 16);
      encoder.copyBufferToBuffer(relief.buffer, 0, pending.buffers[2], 0, sizes[2]);
      if (getTerrain) encoder.copyBufferToBuffer(terrain.buffer, 0, pending.buffers[3], 0, sizes[3]);
      pending.encoded = true;
      pending.frame = frame;
      pending.resize = frame.resize;
      pending.uniformVersion = uniform.version;
      pending.relief = { buffer: relief.buffer, bytes: relief.bytes, version: relief.version };
      pending.terrain = getTerrain ? { buffer: terrain.buffer, bytes: terrain.bytes, version: terrain.version } : null;
      pending.uniformBytes = uniform.bytes.slice();
      pending.manifest = manifest;
      pending.sources = sources;
      status({ phase: "encoded", tileIndex, bytes: sizes.reduce((a, b) => a + b, 0) });
      return true;
    } catch (error) {
      fail(error);
      throw error;
    }
  }
  function afterSubmit(frame) {
    const pending = request;
    if (!pending?.encoded || pending.submitted) return;
    const uniform = getUniforms(), relief = getRelief(), terrain = getTerrain?.();
    if (pending.frame !== frame || frame.uniformWrites !== 1 || frame.resize !== pending.resize || uniform?.version !== pending.uniformVersion || relief?.buffer !== pending.relief.buffer || relief?.version !== pending.relief.version || relief?.bytes !== pending.relief.bytes || getTerrain && (terrain?.buffer !== pending.terrain.buffer || terrain?.bytes !== pending.terrain.bytes || terrain?.version !== pending.terrain.version)) {
      fail(Error("Capture frame/generation changed before submission: " + JSON.stringify({
        sameFrame: pending.frame === frame,
        uniformWrites: frame?.uniformWrites,
        resize: [pending.resize, frame?.resize],
        uniform: [pending.uniformVersion, uniform?.version],
        sameReliefBuffer: relief?.buffer === pending.relief.buffer,
        relief: [pending.relief.version, relief?.version],
        bytes: [pending.relief.bytes, relief?.bytes],
        ...getTerrain ? {
          terrainBuffer: terrain?.buffer === pending.terrain.buffer,
          terrainVersion: [pending.terrain.version, terrain?.version],
          terrainBytes: [pending.terrain.bytes, terrain?.bytes]
        } : {}
      })));
      return;
    }
    clearTimeout(pending.timer);
    pending.submitted = true;
    const maps = pending.buffers.map((buffer) => Promise.resolve().then(() => {
      if (closed || pending.cancelled) throw Error("Capture retired before mapping");
      return buffer.mapAsync(GPUMapMode.READ);
    }));
    mapping = (async () => {
      let timer;
      try {
        const settled = await Promise.race([Promise.allSettled(maps), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Capture readback timeout")), timeoutMs);
        })]);
        const bad = settled.find((result) => result.status === "rejected");
        if (bad) throw bad.reason;
        if (closed || pending.cancelled || request !== pending) throw Error("Capture retired");
        const [scratch, tile, reliefBytes, terrainBytes] = pending.buffers.map((buffer) => new Uint8Array(buffer.getMappedRange()).slice());
        const snapshot = { metadata: {
          captureSchema: getTerrain ? 2 : 1,
          ...getTerrain ? { resourceScope: "atmosphere-body", terrainVersion: pending.terrain.version } : {},
          ...capturePoint === "after-specularLighting" ? { capturePoint } : {},
          scope: getTerrain ? "Actual post-Lighting atmosphere body inputs including complete terrain storage; not standalone Solar replay or frame timing" : capturePoint === "after-specularLighting" ? "Actual post-Lighting input to Solar for one submitted mono tile; not standalone Solar replay or frame timing" : "Actual Prepare output for one submitted mono tile; not full-frame timing",
          ownerSession: frame.ownerSession,
          frameSerial: frame.serial,
          resizeGeneration: frame.resize,
          viewWidth: frame.width,
          viewHeight: frame.height,
          tileIndex: pending.tileIndex,
          uniformVersion: pending.uniformVersion,
          reliefVersion: pending.relief.version,
          manifest: pending.manifest
        }, sections: {
          scratch,
          tile,
          uniforms: pending.uniformBytes,
          relief: reliefBytes,
          ...pending.sources,
          ...getTerrain ? { terrain: terrainBytes } : {}
        } };
        request = null;
        pending.resolve(snapshot);
        status({ phase: "complete", tileIndex: pending.tileIndex });
      } catch (error) {
        if (request === pending) fail(error);
      } finally {
        clearTimeout(timer);
        for (const buffer of pending.buffers) {
          if (buffer.mapState === "mapped") buffer.unmap();
          buffer.destroy();
        }
      }
    })().finally(() => {
      mapping = null;
    });
  }
  return Object.freeze({
    arm,
    encode,
    afterSubmit,
    abort: (reason) => fail(reason instanceof Error ? reason : Error(String(reason))),
    get pending() {
      return !!request;
    },
    get requestedTile() {
      return request?.tileIndex ?? null;
    },
    async close() {
      closed = true;
      if (request) fail(Error("Capture owner closed"));
      await mapping;
    }
  });
}

// tools/candidates/transport-workload-host.mjs
var copySourceGraph = (graph, solar) => ({ manifest: JSON.parse(JSON.stringify(graph.manifest)), files: {
  "specular-prepare.wgsl": graph.files["specular-prepare.wgsl"],
  "specular-expand.wgsl": graph.files["specular-expand.wgsl"],
  ...solar ? {
    "specular-lighting.wgsl": graph.files["specular-lighting.wgsl"],
    "specular-solar-lighting.wgsl": graph.files["specular-solar-lighting.wgsl"]
  } : {}
} });
var methodProxy = (target, methods) => new Proxy(/* @__PURE__ */ Object.create(null), { get(_object, key) {
  if (Object.hasOwn(methods, key)) return methods[key];
  const value = Reflect.get(target, key, target);
  return typeof value === "function" ? value.bind(target) : value;
} });
function installTransportWorkloadHost({
  window,
  document,
  location,
  encodeTransportWorkload,
  extractSpecularTileRays: extractSpecularTileRays2,
  buildInfo,
  capturePoint = "after-specularPrepare",
  summarizeWorkload,
  captureTerrain = false,
  skyDirectionalGraph = null
}) {
  const params = new URLSearchParams(location.search);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || !/^\/ground\//.test(location.pathname) || params.get("qa") !== "planet-shadows" || params.get("gpuStagePerf") !== "specular" || params.get("framePerf") !== "1" || params.get("gpuPassPerf") !== "1") throw Error("Local profiled fixed-scene route required");
  if (typeof encodeTransportWorkload !== "function" || typeof extractSpecularTileRays2 !== "function") throw TypeError("Workload format dependencies");
  if (!["after-specularPrepare", "after-specularLighting"].includes(capturePoint) || capturePoint === "after-specularLighting" && typeof summarizeWorkload !== "function") throw TypeError("Capture phase/statistics dependencies");
  const solar = capturePoint === "after-specularLighting";
  if (typeof captureTerrain !== "boolean" || captureTerrain && !solar) throw TypeError("Terrain snapshot requires Solar input phase");
  if (skyDirectionalGraph !== null && (typeof skyDirectionalGraph !== "function" || !solar)) throw TypeError("Solar comparison transform required");
  const phaseName = solar ? "post-Lighting" : "Prepare";
  const pipelineName = solar ? "specularLighting" : "specularPrepare";
  const pipelineSources = /* @__PURE__ */ new WeakMap(), sceneOwners = /* @__PURE__ */ new WeakMap();
  let current = null, nextSession = 0, ui = null, latest = null;
  const state = { phase: "boot", message: `Waiting for actual ${phaseName}`, tileCount: 0 };
  const show = (patch) => {
    Object.assign(state, patch);
    if (!ui) return;
    ui.status.textContent = JSON.stringify(state, null, 2);
    ui.capture.disabled = !current?.ready || !current?.seenPrepare || current.owner?.pending || state.phase === "encoding" || current?.skyEnabled;
    ui.download.disabled = !latest;
    if (ui.skyPrepare) {
      ui.skyPrepare.disabled = !current?.skyActive || current.skyActive.state !== "unprepared" || current.owner?.pending;
      ui.skyToggle.disabled = !current?.skyActive?.candidate || current.owner?.pending;
      ui.skyToggle.textContent = `Directional sky: ${current?.skyEnabled ? "ON" : "OFF"}`;
    }
  };
  function hook(name, wrap) {
    let value = window[name];
    Object.defineProperty(window, name, { configurable: true, get: () => value, set(next) {
      value = wrap(next);
    } });
    if (value) value = wrap(value);
  }
  hook("EngineRayPassManifest", (api) => ({ ...api, buildSpecularTransportWGSL(...args) {
    const graph = api.buildSpecularTransportWGSL(...args);
    if (current) current.graphs.push(copySourceGraph(graph, solar));
    return graph;
  } }));
  hook("EngineWebGPUUniforms", (api) => ({ ...api, writeWebGPUUniforms(options) {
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
  hook("EngineWebGPUSceneBuffers", (api) => ({ ...api, createWebGPUSceneBuffers(device, options) {
    const s = current;
    const terrainVersions = /* @__PURE__ */ new WeakMap();
    const queue = captureTerrain ? methodProxy(device.queue, { writeBuffer(buffer, ...args) {
      const result = device.queue.writeBuffer(buffer, ...args);
      const meta2 = terrainVersions.get(buffer);
      if (meta2) meta2.version++;
      return result;
    } }) : null;
    const proxy = methodProxy(device, { createBuffer(descriptor) {
      const terrain = captureTerrain && /^terrain-patch(?:-candidate)?$/.test(descriptor.label || "");
      const buffer = device.createBuffer(terrain || /^global-relief(?:-candidate)?$/.test(descriptor.label || "") ? { ...descriptor, usage: descriptor.usage | GPUBufferUsage.COPY_SRC } : descriptor);
      if (terrain) terrainVersions.set(buffer, { version: 0 });
      return buffer;
    }, ...captureTerrain ? { queue } : {} });
    const original = api.createWebGPUSceneBuffers(proxy, options);
    const meta = { bytes: 64, version: 0, summary: options.pointTraceSummary === true };
    const owner = methodProxy(original, {
      uploadGlobalRelief(packet) {
        const result = original.uploadGlobalRelief(packet);
        meta.bytes = packet.byteLength;
        meta.version++;
        return result;
      },
      prepareGlobalRelief(packet) {
        const transaction = original.prepareGlobalRelief(packet), previous = meta.bytes;
        return methodProxy(transaction, {
          commit() {
            const result = transaction.commit();
            meta.bytes = packet.byteLength;
            meta.version++;
            return result;
          },
          rollback() {
            const result = transaction.rollback();
            meta.bytes = previous;
            meta.version++;
            return result;
          }
        });
      },
      setScene(...args) {
        const result = original.setScene(...args);
        meta.version++;
        return result;
      }
    });
    sceneOwners.set(owner, meta);
    if (s) {
      s.device = device;
      s.sceneBuffers = owner;
      s.owner = createTransportWorkloadOwner({
        device,
        getUniforms: () => s.uniform,
        capturePoint,
        ...captureTerrain ? { getTerrain: () => {
          const buffer = owner.terrainBuffer, terrain = terrainVersions.get(buffer);
          if (!terrain) throw Error("Active terrain buffer is not owned by this capture facade");
          return { buffer, bytes: buffer.size, version: terrain.version };
        } } : {},
        getRelief: () => ({ ...meta, buffer: owner.globalReliefBuffer }),
        onStatus: (patch) => {
          if (current === s) show(patch);
        }
      });
    }
    return owner;
  } }));
  hook("EngineWebGPUProPipelines", (api) => ({ ...api, createWebGPUProRenderPipelines(device, options) {
    const s = current, cache = options.pipelineCache;
    if (!cache?.getCompute) return api.createWebGPUProRenderPipelines(device, options);
    const wrapped = methodProxy(cache, { async getCompute(...args) {
      const pipeline = await cache.getCompute(...args);
      pipelineSources.set(pipeline, { code: args[1].code, session: s, sceneBuffers: options.sceneBuffers });
      const graph = skyDirectionalGraph && s?.graphs.find((g) => g.files["specular-solar-lighting.wgsl"] === args[1].code);
      if (graph && !s.skyRecords.has(pipeline)) {
        const descriptor = { ...args[1] };
        const record = { state: "unprepared", candidate: null, error: null, async prepare() {
          if (record.state !== "unprepared" || current !== s) throw Error("Inactive or already prepared comparison");
          record.state = "compiling";
          show({ skyComparison: record.state });
          try {
            const derived = skyDirectionalGraph(copySourceGraph(graph, true));
            const solarFile = "specular-solar-lighting.wgsl";
            if (JSON.stringify(derived?.manifest) !== JSON.stringify(graph.manifest) || typeof derived.files?.[solarFile] !== "string" || derived.files[solarFile] === graph.files[solarFile] || Object.keys(graph.files).some((name) => name !== solarFile && derived.files[name] !== graph.files[name]))
              throw Error("Comparison must change only Solar source");
            const candidate = await cache.getCompute(args[0], { ...descriptor, code: derived.files[solarFile] });
            if (current !== s) throw Error("Comparison scene retired");
            record.candidate = candidate;
            record.state = "ready";
            show({ skyComparison: "ready" });
          } catch (error) {
            record.error = String(error?.message ?? error);
            record.state = "failed";
            if (current === s) show({ skyComparison: "failed", skyComparisonError: record.error });
            throw error;
          }
        } };
        s.skyRecords.set(pipeline, record);
      }
      return pipeline;
    } });
    return api.createWebGPUProRenderPipelines(device, { ...options, pipelineCache: wrapped });
  } }));
  hook("EngineWebGPUGlassTransport", (api) => ({ ...api, createWebGPUTransport(options) {
    if (options.label !== "specular") return api.createWebGPUTransport(options);
    const parameterGroups = /* @__PURE__ */ new WeakMap();
    let scratch;
    const device = options.device;
    const proxy = methodProxy(device, { createBuffer(descriptor) {
      const selected = descriptor.label === "specular-tile-scratch" || descriptor.label === "specular-tile-parameters";
      const buffer = device.createBuffer(selected ? { ...descriptor, usage: descriptor.usage | GPUBufferUsage.COPY_SRC } : descriptor);
      if (descriptor.label === "specular-tile-scratch") scratch = buffer;
      return buffer;
    }, createBindGroup(descriptor) {
      const group = device.createBindGroup(descriptor);
      const binding = descriptor.entries.find((e) => e.binding === 1);
      if (binding?.resource?.buffer) parameterGroups.set(group, binding.resource.buffer);
      return group;
    } });
    const original = api.createWebGPUTransport({ ...options, device: proxy });
    return methodProxy(original, { encode(encoder, pipelines, scene, effects, width, height, slot) {
      const tag = pipelineSources.get(pipelines[pipelineName]), s = tag?.session;
      let selected = pipelines;
      if (skyDirectionalGraph && s && current === s) {
        s.skyActive = s.skyRecords.get(pipelines.specularSolarLighting) ?? null;
        const use = Boolean(s.skyEnabled && s.skyActive?.candidate);
        if (use) selected = { ...pipelines, specularSolarLighting: s.skyActive.candidate };
        show({
          skyComparison: s.skyActive?.state ?? "unavailable",
          skySelected: s.skyEnabled ? "directional" : "canonical",
          skyActual: use ? "directional" : "canonical"
        });
      }
      const graph = s?.graphs.find((g) => g.files[`specular-${solar ? "lighting" : "prepare"}.wgsl`] === tag.code && g.files["specular-prepare.wgsl"] === pipelineSources.get(pipelines.specularPrepare)?.code && g.files["specular-expand.wgsl"] === pipelineSources.get(pipelines.specularExpand)?.code && (!solar || g.files["specular-solar-lighting.wgsl"] === pipelineSources.get(pipelines.specularSolarLighting)?.code));
      let tileIndex = 0;
      const wrappedEncoder = methodProxy(encoder, { beginComputePass(descriptor) {
        const pass = encoder.beginComputePass(descriptor);
        if (descriptor?.label !== `specular-stage-${pipelineName}`) return pass;
        let group, offset;
        return methodProxy(pass, { setBindGroup(index, bindGroup, offsets, ...rest) {
          if (index === 2) {
            group = bindGroup;
            offset = offsets?.[0] ?? 0;
          }
          return offsets === void 0 && !rest.length ? pass.setBindGroup(index, bindGroup) : pass.setBindGroup(index, bindGroup, offsets, ...rest);
        }, end() {
          pass.end();
          const ordinal = tileIndex++;
          if (!s || current !== s || !s.frame || slot !== 0 || !s.frame.mono) return;
          s.seenPrepare = true;
          if (!s.owner?.pending) return;
          try {
            if (!graph || !sceneOwners.has(tag.sceneBuffers) || tag.sceneBuffers !== s.sceneBuffers) throw Error("Actual pipeline/source owner not matched");
            if (width !== options.targetWidth || height !== options.targetHeight) throw Error("Capture requires full mono target");
            s.owner.encode({
              encoder,
              scratch,
              parameters: parameterGroups.get(group),
              dynamicOffset: offset,
              frame: s.frame,
              graph,
              tileIndex: ordinal
            });
          } catch (error) {
            s.owner.abort(error);
          }
        } });
      } });
      try {
        original.encode(wrappedEncoder, selected, scene, effects, width, height, slot);
      } catch (error) {
        s?.owner?.abort(error);
        throw error;
      }
      if (s && current === s) {
        if (s.owner?.pending && s.owner.requestedTile >= tileIndex) s.owner.abort(Error(`Tile out of range; available0..${tileIndex - 1}`));
        show({ tileCount: tileIndex });
      }
    } });
  } }));
  hook("EngineWebGPURHI", (api) => ({ ...api, async createWebGPURHI(...args) {
    if (current) throw Error("Capture overlay requires serialized RHI ownership");
    const s = {
      id: ++nextSession,
      graphs: [],
      uniformVersion: 0,
      frameSerial: 0,
      resize: 0,
      ready: false,
      skyRecords: /* @__PURE__ */ new WeakMap(),
      skyEnabled: false,
      skyActive: null
    };
    latest = null;
    current = s;
    let renderer;
    try {
      renderer = await api.createWebGPURHI(...args);
    } catch (error) {
      await s.owner?.close();
      if (current === s) current = null;
      throw error;
    }
    s.ready = true;
    show({ phase: "ready", message: `Waiting for first actual ${phaseName} frame` });
    return methodProxy(renderer, {
      beginFrame(...frameArgs) {
        const result = renderer.beginFrame(...frameArgs);
        s.frame = { ownerSession: s.id, serial: ++s.frameSerial, resize: s.resize, uniformWrites: 0, width: 0, height: 0, mono: false };
        return result;
      },
      endFrame(...frameArgs) {
        try {
          const result = renderer.endFrame(...frameArgs);
          s.owner?.afterSubmit(s.frame);
          return result;
        } catch (error) {
          s.owner?.abort(error);
          throw error;
        } finally {
          s.frame = null;
        }
      },
      resize(...resizeArgs) {
        s.resize++;
        s.owner?.abort(Error("Capture viewport resized"));
        return renderer.resize(...resizeArgs);
      },
      async dispose(...disposeArgs) {
        try {
          await s.owner?.close();
          return await renderer.dispose(...disposeArgs);
        } finally {
          if (current === s) {
            current = null;
            latest = null;
            show({
              phase: "closed",
              message: "Scene retired",
              ...skyDirectionalGraph ? { skyActual: "none", skySelected: "canonical", skyComparison: "closed" } : {}
            });
          }
        }
      }
    });
  } }));
  document.addEventListener("DOMContentLoaded", () => {
    const panel = document.createElement("aside");
    panel.id = "terrainWorkloadCapture";
    panel.style.cssText = "position:fixed;right:12px;bottom:90px;z-index:90;background:#111e;color:#fff;padding:10px;font:11px monospace;max-width:450px";
    const label = document.createElement("label");
    label.textContent = `Actual ${phaseName} tile `;
    const tile = document.createElement("input");
    tile.type = "number";
    tile.value = "0";
    tile.min = "0";
    tile.setAttribute("aria-label", "Capture tile index");
    label.append(tile);
    const capture = document.createElement("button");
    capture.textContent = captureTerrain ? "Capture atmosphere inputs" : solar ? "Capture Solar inputs" : "Capture actual rays";
    const download = document.createElement("button");
    download.textContent = captureTerrain ? "Download atmosphere inputs" : solar ? "Download Solar inputs" : "Download ray workload";
    const status = document.createElement("pre");
    status.id = "terrainWorkloadCaptureStatus";
    status.style.cssText = "max-height:180px;overflow:auto;white-space:pre-wrap";
    capture.addEventListener("click", async () => {
      const s = current;
      try {
        if (s?.skyEnabled) throw Error("Capture requires canonical Solar selection");
        if (!s?.owner || !s.seenPrepare) throw Error(`No actual ${phaseName} frame yet`);
        const snapshot = await s.owner.arm(Number(tile.value));
        if (current !== s) throw Error("Capture scene changed");
        show({ phase: "encoding" });
        snapshot.metadata.buildInfo = buildInfo;
        const summaryInput = { scratch: snapshot.sections.scratch, tile: snapshot.sections.tile, manifest: snapshot.metadata.manifest };
        const rays = solar ? null : extractSpecularTileRays2(summaryInput);
        const solarSummary = solar ? summarizeWorkload(summaryInput) : null;
        const encoded = await encodeTransportWorkload(snapshot);
        if (current !== s) return;
        latest = encoded;
        show({
          phase: "saved",
          bytes: latest.byteLength,
          ...solar ? { capturePoint, solarSummary: { counts: solarSummary.counts, scope: solarSummary.scope } } : { eligibleRays: rays.rays.length / 8, counts: rays.counts },
          frameSerial: snapshot.metadata.frameSerial,
          tileIndex: snapshot.metadata.tileIndex
        });
      } catch (error) {
        if (current === s) show({ phase: "failed", message: String(error.message || error) });
      }
    });
    download.addEventListener("click", () => {
      if (!latest) return;
      const url = window.URL.createObjectURL(new Blob([latest], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = captureTerrain ? "air-atmosphere-inputs.airatm" : solar ? "air-solar-leaves.airslf" : "air-specular-workload.airray";
      link.click();
      setTimeout(() => window.URL.revokeObjectURL(url), 1e3);
    });
    panel.append(label, capture, download, status);
    let skyPrepare, skyToggle;
    if (skyDirectionalGraph) {
      skyPrepare = document.createElement("button");
      skyPrepare.textContent = "Prepare directional sky comparison";
      skyToggle = document.createElement("button");
      skyToggle.textContent = "Directional sky: OFF";
      skyPrepare.addEventListener("click", async () => {
        const s = current, record = s?.skyActive;
        if (!record || s.owner?.pending) return;
        try {
          await record.prepare();
        } catch {
        }
      });
      skyToggle.addEventListener("click", () => {
        const s = current;
        if (!s?.skyActive?.candidate || s.owner?.pending) return;
        s.skyEnabled = !s.skyEnabled;
        show({ skySelected: s.skyEnabled ? "directional" : "canonical" });
      });
      panel.append(skyPrepare, skyToggle);
    }
    document.body.append(panel);
    ui = { status, capture, download, skyPrepare, skyToggle };
    show({});
  });
  return Object.freeze({ getStatus: () => ({ ...state }) });
}

// tools/candidates/transport-workload-binary.mjs
var MiB = 1024 * 1024;
var MAX_TOTAL = 128 * MiB;
var MAX_JSON = 64 * 1024;
var LIMITS = [32 * MiB, 16, 64 * 1024, 80 * MiB, 2 * MiB, 2 * MiB];
var forbidden = (key) => ["__proto__", "constructor", "prototype"].includes(key);
var utf8 = new TextEncoder();
function extractSpecularTileRays({ scratch, tile, manifest } = {}) {
  if (!(scratch instanceof Uint8Array) || scratch.byteLength > 32 * MiB || !(tile instanceof Uint8Array) || tile.byteLength !== 16) throw TypeError("Invalid scratch/tile bytes");
  if (manifest?.recordType !== "SpecularCompactPixel" || manifest.primaryWater !== false || manifest.bytesPerPixel !== 384 || manifest.entryPoint !== "specularMain" || manifest.tileABI?.group !== 2 || manifest.tileABI?.binding !== 1 || manifest.tileABI?.bytes !== 16 || manifest.tileABI?.type !== "uniform" || manifest.tileABI?.dynamicOffset !== true || JSON.stringify(manifest.tileABI?.fields) !== '["localOriginX","localOriginY","width","height"]') {
    throw Error("Dry compact Specular manifest required");
  }
  const layouts = manifest.layouts, cache = /* @__PURE__ */ new Map(), pending = /* @__PURE__ */ new Set();
  const primitive = { f32: [4, 4], vec2f: [8, 8], vec3f: [12, 16], vec4f: [16, 16] };
  function layout(name) {
    if (Object.hasOwn(primitive, name)) return primitive[name];
    if (cache.has(name)) return cache.get(name);
    if (!layouts || !Object.hasOwn(layouts, name) || pending.has(name) || pending.size > 8) throw Error("Invalid manifest layout graph");
    const item = layouts[name];
    pending.add(name);
    if (!Array.isArray(item.members) || !item.members.length || item.members.length > 32) throw Error("Invalid manifest members");
    let end = 0, alignment = 1;
    const names = /* @__PURE__ */ new Set();
    for (const member2 of item.members) {
      if (!member2 || typeof member2.name !== "string" || names.has(member2.name) || forbidden(member2.name)) throw Error("Invalid manifest member");
      names.add(member2.name);
      const [size, a] = layout(member2.type), offset = Math.ceil(end / a) * a;
      if (member2.offset !== offset || member2.size !== size || member2.alignment !== a) throw Error("Invalid manifest member layout");
      alignment = Math.max(alignment, a);
      end = offset + size;
    }
    const stride = Math.ceil(end / alignment) * alignment;
    if (item.stride !== stride || item.size !== stride || item.alignment !== alignment) throw Error("Invalid manifest struct layout");
    pending.delete(name);
    cache.set(name, [stride, alignment]);
    return [stride, alignment];
  }
  if (layout("SpecularCompactPixel")[0] !== 384 || layout("SpecularStageBase")[0] !== 192) throw Error("Compact record stride mismatch");
  function member(type, name, expected) {
    const result = layouts[type].members.find((item) => item.name === name);
    if (!result || result.type !== expected) throw Error("Missing manifest field: " + name);
    return result.offset;
  }
  const isSpecular = member("SpecularCompactPixel", "isSpecular", "f32");
  const base = member("SpecularCompactPixel", "base", "SpecularStageBase");
  const apply = base + member("SpecularStageBase", "applyReflection", "f32");
  const origin = base + member("SpecularStageBase", "reflOrigin", "vec3f");
  const direction = base + member("SpecularStageBase", "reflDir", "vec3f");
  const tileView = new DataView(tile.buffer, tile.byteOffset, tile.byteLength);
  const [x, y, width, height] = Array.from({ length: 4 }, (_, i) => tileView.getUint32(i * 4, true));
  const records = width * height;
  if (width < 1 || height < 1 || width > 256 || height > 256 || records > 256 * 256 || x + width - 1 > 4294967295 || y + height - 1 > 4294967295 || scratch.length < records * 384) throw RangeError("Tile/scratch extent");
  const view = new DataView(scratch.buffer, scratch.byteOffset, scratch.byteLength), active = [];
  for (let index = 0; index < records; index++) {
    const at = index * 384;
    if (view.getFloat32(at + isSpecular, true) < 0.5 || view.getFloat32(at + apply, true) < 0.5) continue;
    for (const field of [origin, direction]) for (let axis = 0; axis < 3; axis++) {
      if (!Number.isFinite(view.getFloat32(at + field + axis * 4, true))) throw Error("Nonfinite active Specular ray");
    }
    active.push(index);
  }
  const rays = new Float32Array(active.length * 8), rayWords = new Uint32Array(rays.buffer);
  const pixelIds = new Uint32Array(active.length * 2);
  active.forEach((index, out) => {
    for (let axis = 0; axis < 3; axis++) {
      rayWords[out * 8 + axis] = view.getUint32(index * 384 + origin + axis * 4, true);
      rayWords[out * 8 + axis + 4] = view.getUint32(index * 384 + direction + axis * 4, true);
    }
    rays[out * 8 + 3] = 1;
    pixelIds[out * 2] = x + index % width;
    pixelIds[out * 2 + 1] = y + Math.floor(index / width);
  });
  return Object.freeze({ rays, pixelIds, counts: Object.freeze({ records, active: active.length, inactive: records - active.length }) });
}

// tools/candidates/solar-leaf-workload.mjs
var MIB = 1024 * 1024;
var TOTAL = 128 * MIB;
var JSON_LIMIT = 64 * 1024;
var MAGIC = [65, 73, 82, 83, 76, 70, 48, 49];
var POINT = "after-specularLighting";
var NAMES = ["scratch", "tile", "uniforms", "relief", "prepare", "expand", "lighting", "solar"];
var LIMITS2 = [32 * MIB, 16, 64 * 1024, 80 * MIB, 2 * MIB, 2 * MIB, 2 * MIB, 2 * MIB];
var utf82 = new TextEncoder();
var align = (n) => Math.ceil(n / 4) * 4;
var forbidden2 = (key) => ["__proto__", "constructor", "prototype"].includes(key);
function own(object, key) {
  const d = object && Object.getOwnPropertyDescriptor(object, key);
  if (!d || !Object.hasOwn(d, "value")) throw TypeError("Own data property required: " + key);
  return d.value;
}
function shape(object, keys) {
  if (!object || typeof object !== "object" || Reflect.ownKeys(object).length !== keys.length || keys.some((key) => !Object.hasOwn(object, key))) throw TypeError("Solar workload object shape");
}
function metadataCopy(input) {
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 16384 || depth > 16) throw RangeError("Metadata complexity");
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.length <= JSON_LIMIT) return value;
    if (!value || typeof value !== "object") throw TypeError("Plain JSON metadata required");
    if (Array.isArray(value)) {
      if (value.length > 8192 || Reflect.ownKeys(value).length !== value.length + 1) throw RangeError("Metadata array");
      return Object.freeze(Array.from({ length: value.length }, (_, i) => copy(own(value, i), depth + 1)));
    }
    const p = Object.getPrototypeOf(value);
    if (p !== null && Object.getPrototypeOf(p) !== null) throw TypeError("Metadata prototype");
    const keys = Reflect.ownKeys(value), result2 = {};
    if (keys.length > 4096) throw RangeError("Metadata object budget");
    for (const key of keys) {
      if (typeof key !== "string" || forbidden2(key) || depth === 0 && ["schema", "version", "sections"].includes(key)) throw TypeError("Reserved metadata key");
      result2[key] = copy(own(value, key), depth + 1);
    }
    return Object.freeze(result2);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw TypeError("Metadata object required");
  const result = copy(input, 0);
  if (result.capturePoint !== POINT) throw Error("Post-Lighting capturePoint required");
  if (utf82.encode(JSON.stringify(result)).length > JSON_LIMIT) throw RangeError("Metadata JSON budget");
  return result;
}
function sectionLength(name, length) {
  const i = NAMES.indexOf(name);
  if (i < 0 || !Number.isSafeInteger(length) || length < 0 || length > LIMITS2[i] || name === "tile" && length !== 16) throw RangeError("Section budget: " + name);
}
async function hash(bytes) {
  if (!globalThis.crypto?.subtle) throw Error("crypto.subtle SHA-256 required");
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (x) => x.toString(16).padStart(2, "0")).join("");
}
async function encodeSolarLeafWorkload({ metadata, sections } = {}) {
  const ownedMetadata = metadataCopy(metadata);
  shape(sections, NAMES);
  const inputs = NAMES.map((name) => {
    const bytes2 = own(sections, name);
    if (!(bytes2 instanceof Uint8Array)) throw TypeError("Uint8Array section required");
    sectionLength(name, bytes2.length);
    return bytes2;
  });
  const owned = inputs.map((bytes2) => new Uint8Array(bytes2));
  const table = NAMES.map((name, i) => ({ name, offset: 0, length: owned[i].length, sha256: "0".repeat(64) }));
  const envelope = { schema: 1, version: 1, capturePoint: POINT, metadata: ownedMetadata, sections: table };
  let json, total = 0, stable = false;
  for (let iteration = 0; iteration < 16; iteration++) {
    json = utf82.encode(JSON.stringify(envelope));
    if (json.length > JSON_LIMIT) throw RangeError("Workload JSON budget");
    let cursor = align(16 + json.length);
    stable = true;
    for (const item of table) {
      if (item.offset !== cursor) stable = false;
      item.offset = cursor;
      cursor = align(cursor + item.length);
    }
    total = cursor;
    if (total > TOTAL) throw RangeError("Workload total budget");
    if (stable) break;
  }
  if (!stable) throw Error("Solar workload layout convergence");
  for (let i = 0; i < owned.length; i++) table[i].sha256 = await hash(owned[i]);
  json = utf82.encode(JSON.stringify(envelope));
  const bytes = new Uint8Array(total), view = new DataView(bytes.buffer);
  bytes.set(MAGIC);
  view.setUint32(8, json.length, true);
  view.setUint32(12, total, true);
  bytes.set(json, 16);
  owned.forEach((item, i) => bytes.set(item, table[i].offset));
  return bytes;
}
var FIELDS = {
  Hit: [["t", "f32"], ["normal", "vec3f"], ["color", "vec3f"], ...["reflectivity", "roughness", "emission", "isGravityBody", "isCharacter", "isRing", "isWater"].map((n) => [n, "f32"]), ["uv", "vec2f"], ["sphereId", "f32"]],
  SpecularStageBase: [...["applyReflection", "reflectionFade", "mixFactor", "useShaded"].map((n) => [n, "f32"]), ...["camPos", "rd", "reflOrigin", "reflDir"].map((n) => [n, "vec3f"]), ["primaryHit", "Hit"], ["baseColor", "vec3f"]],
  SpecularContinuationLeaf: [["ro", "vec3f"], ["rd", "vec3f"], ["hit", "Hit"], ...["useShaded", "useApprox", "inWater", "waterPath", "status"].map((n) => [n, "f32"]), ["color", "vec3f"], ["weight", "f32"]],
  SpecularCompactPixel: [...["isSpecular", "usePassThrough", "atmosphereDist", "pad"].map((n) => [n, "f32"]), ["base", "SpecularStageBase"], ["leaf", "SpecularContinuationLeaf"]]
};
function compactLayout(manifest) {
  if (manifest?.recordType !== "SpecularCompactPixel" || manifest.primaryWater !== false || manifest.bytesPerPixel !== 384 || manifest.entryPoint !== "specularMain" || manifest.tileABI?.group !== 2 || manifest.tileABI.binding !== 1 || manifest.tileABI.bytes !== 16 || manifest.tileABI.type !== "uniform" || manifest.tileABI.dynamicOffset !== true || JSON.stringify(manifest.tileABI.fields) !== '["localOriginX","localOriginY","width","height"]') throw Error("Dry compact Specular manifest required");
  const types = { f32: [4, 4], vec2f: [8, 8], vec3f: [12, 16] }, offsets = {};
  for (const [name, fields] of Object.entries(FIELDS)) {
    const item = manifest.layouts?.[name];
    if (!item || !Array.isArray(item.members) || item.members.length !== fields.length) throw Error("Manifest members");
    let end = 0, alignment = 1;
    offsets[name] = {};
    fields.forEach(([field, type], i) => {
      const [size, a] = types[type], offset = Math.ceil(end / a) * a, member = item.members[i];
      if (member.name !== field || member.type !== type || member.offset !== offset || member.size !== size || member.alignment !== a) throw Error("Manifest member ABI");
      offsets[name][field] = offset;
      alignment = Math.max(alignment, a);
      end = offset + size;
    });
    const stride = Math.ceil(end / alignment) * alignment;
    if (item.size !== stride || item.stride !== stride || item.alignment !== alignment) throw Error("Manifest stride");
    types[name] = [stride, alignment];
  }
  return offsets;
}
function summarizeSolarLeafWorkload({ scratch, tile, manifest } = {}) {
  if (!(scratch instanceof Uint8Array) || scratch.length > 32 * MIB || !(tile instanceof Uint8Array) || tile.length !== 16) throw TypeError("Solar scratch/tile bytes");
  const offsets = compactLayout(manifest), tv = new DataView(tile.buffer, tile.byteOffset, 16);
  const [x, y, width, height] = [0, 1, 2, 3].map((i) => tv.getUint32(i * 4, true));
  const records = width * height;
  if (!width || !height || width > 256 || height > 256 || x + width - 1 > 4294967295 || y + height - 1 > 4294967295 || scratch.length < records * 384) throw RangeError("Tile/scratch extent");
  const view = new DataView(scratch.buffer, scratch.byteOffset, scratch.byteLength);
  const counts = { records, nonSpecular: 0, passThrough: 0, disabledReflection: 0, sky: 0, unshaded: 0, emissive: 0, shadedSurface: 0 };
  const categories = [], pixelIds = new Uint32Array(records * 2);
  for (let index = 0; index < records; index++) {
    const start = index * 384, base = start + offsets.SpecularCompactPixel.base, leaf = start + offsets.SpecularCompactPixel.leaf;
    const hit = leaf + offsets.SpecularContinuationLeaf.hit;
    const read = (at) => {
      const value = view.getFloat32(at, true);
      if (!Number.isFinite(value)) throw Error("Nonfinite required Solar field at record " + index);
      return value;
    };
    const vector = (at, count = 3) => {
      for (let k = 0; k < count; k++) read(at + k * 4);
    };
    const specular = read(start + offsets.SpecularCompactPixel.isSpecular), pass = read(start + offsets.SpecularCompactPixel.usePassThrough);
    let category;
    if (pass > 0.5) {
      if (!(specular < 0.5)) throw Error("Contradictory Specular/passThrough markers");
      category = "passThrough";
    } else if (specular < 0.5) category = "nonSpecular";
    else if (read(base + offsets.SpecularStageBase.applyReflection) < 0.5) category = "disabledReflection";
    else {
      vector(leaf + offsets.SpecularContinuationLeaf.ro);
      vector(leaf + offsets.SpecularContinuationLeaf.rd);
      vector(leaf + offsets.SpecularContinuationLeaf.color);
      const t = read(hit + offsets.Hit.t);
      if (t < 0) category = "sky";
      else if (!(read(leaf + offsets.SpecularContinuationLeaf.useShaded) > 0.5)) {
        vector(hit + offsets.Hit.color);
        category = "unshaded";
      } else if (read(hit + offsets.Hit.emission) > Math.fround(1e-3)) category = "emissive";
      else {
        for (const [name, type] of FIELDS.Hit) vector(hit + offsets.Hit[name], type === "vec3f" ? 3 : type === "vec2f" ? 2 : 1);
        read(leaf + offsets.SpecularContinuationLeaf.useApprox);
        category = "shadedSurface";
      }
    }
    counts[category]++;
    categories.push(category);
    pixelIds[index * 2] = x + index % width;
    pixelIds[index * 2 + 1] = y + Math.floor(index / width);
  }
  return Object.freeze({
    counts: Object.freeze(counts),
    pixelIds,
    categories: Object.freeze(categories),
    scope: "Authentic post-Lighting leaf classification only; insufficient resources for standalone Solar replay. No query, GPU timing or FPS inference."
  });
}

// tools/candidates/atmosphere-workload.mjs
var MIB2 = 1024 * 1024;
var TOTAL2 = 128 * MIB2;
var HEADER = 96;
var MAGIC2 = [65, 73, 82, 65, 84, 77, 48, 49];
var POINT2 = "after-specularLighting";
var SCOPE = "atmosphere-body";
var NAMES2 = ["scratch", "tile", "uniforms", "relief", "prepare", "expand", "lighting", "solar"];
var LIMITS3 = [32 * MIB2, 16, 65536, 80 * MIB2, 2 * MIB2, 2 * MIB2, 2 * MIB2, 2 * MIB2];
var typed = Object.getPrototypeOf(Uint8Array.prototype);
var lengthOf = Object.getOwnPropertyDescriptor(typed, "length").get;
var bufferOf = Object.getOwnPropertyDescriptor(typed, "buffer").get;
function own2(object, key) {
  const d = object && Object.getOwnPropertyDescriptor(object, key);
  if (!d || !Object.hasOwn(d, "value")) throw TypeError("Own data property required: " + key);
  return d.value;
}
function shape2(object, keys) {
  if (!object || typeof object !== "object" || Reflect.ownKeys(object).length !== keys.length || keys.some((key) => !Object.hasOwn(object, key))) throw TypeError("Atmosphere workload object shape");
}
function byteLength(bytes) {
  if (!(bytes instanceof Uint8Array) || !ArrayBuffer.isView(bytes)) throw TypeError("Uint8Array required");
  const buffer = bufferOf.call(bytes);
  if (typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer) {
    throw TypeError("Shared workload storage unsupported");
  }
  return lengthOf.call(bytes);
}
function copyBytes(bytes, length) {
  const copy = new Uint8Array(length);
  Uint8Array.prototype.set.call(copy, bytes);
  return copy;
}
function metadataSnapshot(input) {
  let nodes = 0;
  function copy(value, depth) {
    if (++nodes > 16384 || depth > 16) throw RangeError("Metadata complexity");
    if (value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.length <= 65536) return value;
    if (!value || typeof value !== "object") throw TypeError("Plain JSON metadata required");
    if (Array.isArray(value)) {
      const length = own2(value, "length");
      if (length > 8192 || Reflect.ownKeys(value).length !== length + 1) throw RangeError("Metadata array");
      return Object.freeze(Array.from({ length }, (_, i) => copy(own2(value, i), depth + 1)));
    }
    const prototype = Object.getPrototypeOf(value), keys = Reflect.ownKeys(value);
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) throw TypeError("Metadata prototype");
    if (keys.length > 4096 || keys.some((key) => typeof key !== "string")) throw TypeError("Metadata keys");
    if (keys.some((key) => ["__proto__", "constructor", "prototype"].includes(key) || depth === 0 && ["schema", "version", "sections"].includes(key))) throw TypeError("Reserved metadata key");
    return Object.freeze(Object.fromEntries(keys.map((key) => [key, copy(own2(value, key), depth + 1)])));
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw TypeError("Metadata object required");
  const result = copy(input, 0);
  if (new TextEncoder().encode(JSON.stringify(result)).length > 65536) throw RangeError("Metadata JSON budget");
  return result;
}
function generation(metadata, expected) {
  const version = own2(metadata, "terrainVersion");
  if (own2(metadata, "captureSchema") !== 2 || own2(metadata, "resourceScope") !== SCOPE || own2(metadata, "capturePoint") !== POINT2 || !Number.isInteger(version) || version < 0 || version > 4294967295 || expected !== void 0 && version !== expected) {
    throw RangeError("Atmosphere metadata/schema/terrain generation mismatch");
  }
  return version;
}
function terrainLength(length) {
  if (length < 4 || length > 16 * MIB2 || length % 4) throw RangeError("Terrain section budget/alignment");
}
async function digest(bytes) {
  if (!globalThis.crypto?.subtle) throw Error("crypto.subtle SHA-256 required");
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
}
function snapshotAtmosphereWorkload(input) {
  shape2(input, ["metadata", "sections"]);
  const metadata = metadataSnapshot(own2(input, "metadata")), version = generation(metadata);
  const sections = own2(input, "sections");
  shape2(sections, [...NAMES2, "terrain"]);
  const inputs = [...NAMES2, "terrain"].map((name) => own2(sections, name));
  const lengths = inputs.map(byteLength);
  terrainLength(lengths[8]);
  for (let i = 0; i < NAMES2.length; i++) {
    if (lengths[i] > LIMITS3[i] || NAMES2[i] === "tile" && lengths[i] !== 16) throw RangeError("Legacy section budget: " + NAMES2[i]);
  }
  if (HEADER + 16 + lengths.reduce((a, b) => a + b, 0) > TOTAL2) throw RangeError("Atmosphere total budget");
  const copies = inputs.map((bytes, i) => copyBytes(bytes, lengths[i]));
  return Object.freeze({ metadata, sections: Object.freeze(Object.fromEntries([...NAMES2, "terrain"].map((name, i) => [name, copies[i]]))) });
}
async function encodeAtmosphereWorkload(input) {
  const { metadata, sections } = snapshotAtmosphereWorkload(input), version = generation(metadata);
  const legacy = Object.fromEntries(NAMES2.map((name) => [name, sections[name]]));
  const terrain = sections.terrain;
  const nested = await encodeSolarLeafWorkload({ metadata, sections: legacy });
  const total = HEADER + nested.length + terrain.length;
  if (nested.length < 16 || nested.length % 4 || total > TOTAL2) throw RangeError("Atmosphere total/nested budget");
  const nestedHash = await digest(nested), terrainHash = await digest(terrain);
  const bytes = new Uint8Array(total), view = new DataView(bytes.buffer);
  bytes.set(MAGIC2);
  view.setUint32(8, 1, true);
  view.setUint32(12, total, true);
  view.setUint32(16, nested.length, true);
  view.setUint32(20, terrain.length, true);
  view.setUint32(24, version, true);
  view.setUint32(28, 0, true);
  bytes.set(nestedHash, 32);
  bytes.set(terrainHash, 64);
  bytes.set(nested, HEADER);
  bytes.set(terrain, HEADER + nested.length);
  return bytes;
}

// tools/candidates/parent-erp-directional.mjs
var PARENT_ERP_CANDIDATE_REVISION = "positive-grazing-v3";
var PINS = Object.freeze({
  globalReliefFineCoordinate: 1275546379,
  globalReliefFineWeight: 973947492,
  globalReliefPrimaryHeight: 2850056450,
  globalReliefSampleHeight: 296629646,
  globalReliefParentVersion: 87568567,
  globalReliefDirection: 2958570415,
  globalReliefLatLon: 3531336821,
  globalReliefRadialAltitude: 372019183,
  globalReliefIntervalProduct: 4196457304,
  globalReliefPointVector: 225843001,
  globalReliefPointTraceDistance: 3316616781,
  globalReliefTraceSample: 3397582559,
  intersectGlobalReliefDistance: 3008519314
});
var HELPER = `
fn parentERPDirectionalTrace(pos: vec3f, rd: vec3f, ll: vec2f,
  field: f32, parentBound: f32, tangentSpeed: f32, pointDistance: f32) -> vec2f {
  let invalid = vec2f(-1.0, 0.0);
  if (globalRelief[0] != 3.0 || globalReliefParentVersion() != 1.0
    || globalRelief[9] <= 0.0 || globalRelief[10] != 602.0) { return invalid; }
  let rdLen = length(rd);
  // Radius envelopes assume an exterior segment before its first root.
  // Interior/near-band starts retain the original bound instead.
  if (!(rdLen > 1e-12 && rdLen < 1e20 && field > 0.05 && field < 1e20
    && parentBound >= 1.0 && parentBound <= 10000.0 && pointDistance > 1.0)) { return invalid; }
  let direction = globalReliefDirection(pos);
  // Cost admission only: the old certified trace remains the fallback.
  if (!(abs(direction.y) < 0.999999) || abs(dot(rd, direction)) > 0.05 * rdLen) { return invalid; }
  let rate = min(parentBound * rdLen,
    rdLen + sqrt(max(0.0, parentBound * parentBound - 1.0)) * tangentSpeed);
  if (!(rate > 0.0 && rate < 1e20)) { return invalid; }
  let coordinate = globalReliefFineCoordinate(ll.x, ll.y) * 60.0 + vec2f(0.5);
  if (!all(abs(coordinate) < vec2f(1e6))) { return invalid; }
  let lower = floor(coordinate) - vec2f(1.0);
  let upper = lower + vec2f(3.0);
  // Weight one throughout the full rectangle, not merely at this position.
  if (any(lower < vec2f(30.5)) || any(upper > vec2f(570.5))) { return invalid; }
  let first = vec2u(lower);
  let data = u32(globalRelief[9]);
  if (data > arrayLength(&globalRelief)
    || 602u * 602u > arrayLength(&globalRelief) - data) { return invalid; }
  let cellsPerRadian = 60.0 * 57.29577951308232;
  let span = (upper - lower) / cellsPerRadian;
  let latitude = radians(ll.x);
  let cosine = max(0.0, cos(abs(latitude) + span.y) - 0.00001);
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;
  if (!(radius > 0.0 && outer >= radius && outer < 1e20 && cosine > 0.000001)) { return invalid; }
  let edge = min(coordinate - lower, upper - coordinate) / cellsPerRadian;
  let localReach = radius * min(sin(edge.y), cosine * sin(edge.x)) - 2.0;
  let reach = min(pointDistance, localReach);
  let safeDistance = abs(field) / rate * rdLen;
  // Reject before the sixteen fine-node reads, as in the point-local helper.
  if (!(reach > 1.0 && reach > safeDistance)) { return invalid; }
  var dx = vec2f(1e30, -1e30);
  var dy = vec2f(1e30, -1e30);
  var previous = vec4f(0.0);
  for (var y = 0u; y < 4u; y++) {
    let at = data + (first.y + y) * 602u + first.x;
    let row = globalReliefPointVector(at);
    if (!(all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0)))) { return invalid; }
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)),
      max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) {
      let delta = row - previous;
      dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))),
        max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w))));
    }
    previous = row;
  }
  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));
  let north = cross(direction, east);
  let cosMin = max(0.000001, cos(abs(latitude) + span.y) - 0.00001);
  let cosMax = min(1.0, cos(max(0.0, abs(latitude) - span.y)) + 0.00001);
  let eastSpeed = globalReliefIntervalProduct(vec2f(dot(rd, east)) + vec2f(-1.0, 1.0) * span.x * rdLen,
    vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
  let northSpeed = globalReliefIntervalProduct(vec2f(dot(rd, north)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen,
    vec2f(1.0 / outer, 1.0 / radius));
  let longitudeRate = globalReliefIntervalProduct(dx * cellsPerRadian, eastSpeed);
  // ERP Y increases south: negate AND reverse the ordered node-delta interval.
  let latitudeRate = globalReliefIntervalProduct(dy.yx * (-cellsPerRadian), northSpeed);
  let radialRate = vec2f(dot(rd, direction)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen;
  let derivative = radialRate - longitudeRate.yx - latitudeRate.yx;
  let bound = (max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen;
  if (!(bound > 0.0 && bound < 10000.0 && bound * rdLen < rate)) { return invalid; }
  return vec2f(bound, reach);
}
`;
var PARENT_RETURN = `      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);`;
var REPLACEMENT = `      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);`;
function applyParentERPDirectionalSource(source, functionRange) {
  if (typeof source !== "string" || typeof functionRange !== "function" || /\bparentERP|\blocalERP\b/.test(source)) {
    throw Error("Unmodified parent ERP source and functionRange required");
  }
  let target;
  for (const [name, expected] of Object.entries(PINS)) {
    const range = functionRange(source, name);
    if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end > source.length || range.end <= range.start || range.text !== source.slice(range.start, range.end)) throw Error("Parent ERP function range drift: " + name);
    let text = range.text.replace(/\r\n/g, "\n");
    if (name === "globalReliefTraceSample") {
      target = { ...range, text };
      text = text.replace("{ capturedReliefQueries++;", "{");
    }
    let hash2 = 2166136261;
    for (const c of text) hash2 = Math.imul(hash2 ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash2 !== expected) throw Error("Canonical parent ERP dependency drift: " + name);
  }
  for (const constant of ["const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;", "const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;"]) {
    if (source.split(constant).length !== 2) throw Error("Canonical solver constant drift");
  }
  if (target.text.split(PARENT_RETURN).length !== 2) throw Error("Parent-only return anchor drift");
  return source.slice(0, target.start) + HELPER + target.text.replace(PARENT_RETURN, REPLACEMENT) + source.slice(target.end);
}

// tools/candidates/blend-erp-directional.mjs
var INSERT = `    // blendERP: both field components must share the same certified segment.
    if (globalRelief[0] == 3.0 && globalReliefParentVersion() == 1.0
      && frame.up.w > 0.0 && frame.up.w < 1e20
      && all(abs(frame.grid.zw) > vec2f(0.0)) && all(abs(frame.grid.zw) < vec2f(1e20))) {
      let blendERPLen = length(rd);
      if (blendERPLen > 1e-12 && blendERPLen < 1e20 && reach > safeDistance) {
        let blendERPBodyOrigin = normalize(uCamPos() - uBodyCenter())
          * (uGravityBodyRadius() + uCameraHeight()) + pos - uCamPos();
        let blendERPTangent = min(blendERPLen,
          length(cross(blendERPBodyOrigin, rd)) / (uGravityBodyRadius() + globalRelief[4]));
        let blendERPParentField = globalReliefRadialAltitude(pos) - parentHeight;
        // This numeric cap is POINT CELL reach, not point-entry distance.
        // We are already in the actor blend; an actor-entry lookup is invalid here.
        let blendERPParent = parentERPDirectionalTrace(pos, rd, ll, blendERPParentField,
          globalRelief[d + 3u], blendERPTangent, reach);
        let blendERPReach = min(reach, blendERPParent.y);
        if (blendERPParent.x > 0.0 && blendERPParent.x < 10000.0
          && blendERPReach > 1.0 && blendERPReach > safeDistance && blendERPReach < 1e20) {
          let blendERPDirection = globalReliefDirection(pos);
          let blendERPEast = normalize(cross(vec3f(0.0, 1.0, 0.0), blendERPDirection));
          let blendERPNorth = cross(blendERPDirection, blendERPEast);
          let blendERPEastSpeed = globalReliefIntervalProduct(
            vec2f(dot(rd, blendERPEast)) + vec2f(-1.0, 1.0) * span.x * blendERPLen,
            vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
          let blendERPNorthSpeed = globalReliefIntervalProduct(
            vec2f(dot(rd, blendERPNorth)) + vec2f(-1.0, 1.0) * (span.x + span.y) * blendERPLen,
            vec2f(1.0 / outer, 1.0 / radius));
          let blendERPLongitude = globalReliefIntervalProduct(dx * frame.grid.z, blendERPEastSpeed);
          let blendERPLatitude = globalReliefIntervalProduct(dy.yx * frame.grid.w, blendERPNorthSpeed);
          let blendERPRadial = vec2f(dot(rd, blendERPDirection))
            + vec2f(-1.0, 1.0) * (span.x + span.y) * blendERPLen;
          let blendERPDerivative = blendERPRadial - blendERPLongitude.yx - blendERPLatitude.yx;
          let blendERPPointBound = (max(abs(blendERPDerivative.x), abs(blendERPDerivative.y))
            * 1.001 + 0.0001 * blendERPLen) / blendERPLen;
          // Hparent' = radial' - Fparent'; all rates below are per metre.
          let blendERPParentHeightBound = max(abs(blendERPRadial.x), abs(blendERPRadial.y))
            / blendERPLen + blendERPParent.x;
          let blendERPDelta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight))
            + blendERPParentHeightBound * blendERPReach;
          // w=wx*wy with wx,wy in [0,1]; sum the active-axis rates, not their norm.
          let blendERPWeightRate = 1.5 / frame.up.w * (
            select(0.0, max(abs(blendERPEastSpeed.x), abs(blendERPEastSpeed.y)) * abs(frame.grid.z), blendAxes.x)
            + select(0.0, max(abs(blendERPNorthSpeed.x), abs(blendERPNorthSpeed.y)) * abs(frame.grid.w), blendAxes.y)) / blendERPLen;
          let blendERPBound = (max(blendERPParent.x, blendERPPointBound)
            + blendERPDelta * blendERPWeightRate) * 1.001 + 0.0001;
          // Compare against the old effective scalar rate without changing its
          // original fallthrough below. These duplicate scalar terms do no reads.
          let blendERPReferenceDelta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight))
            + parentSlope * outer * length(span);
          let blendERPReferenceFine = length(vec2f(max(abs(dx.x), abs(dx.y)) * frame.grid.z / cosMin,
            max(abs(dy.x), abs(dy.y)) * abs(frame.grid.w))) / radius;
          let blendERPReferenceBlend = 1.5 * blendERPReferenceDelta / (frame.up.w * radius)
            * length(select(vec2f(0.0), abs(frame.grid.zw) / vec2f(cosMin, 1.0), blendAxes));
          let blendERPReferenceSlope = max(parentSlope, blendERPReferenceFine) + blendERPReferenceBlend;
          let blendERPReferenceBound = min(globalRelief[6], sqrt(1.0 + blendERPReferenceSlope * blendERPReferenceSlope) * 1.001);
          let blendERPReferenceRate = min(blendERPReferenceBound,
            1.0 + sqrt(max(0.0, blendERPReferenceBound * blendERPReferenceBound - 1.0)) * blendERPTangent / blendERPLen);
          if (blendERPBound > 0.0 && blendERPBound < 10000.0 && blendERPBound < blendERPReferenceRate) {
            return vec3f(blendERPBound, blendERPReach, 1.0);
          }
        }
      }
    }
`;
function pinnedRange(source, name, expected, functionRange) {
  const range = functionRange(source, name);
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end <= range.start || range.end > source.length || range.text !== source.slice(range.start, range.end)) throw Error("Blend ERP function range drift");
  const text = range.text.replace(/\r\n/g, "\n");
  let hash2 = 2166136261;
  for (const c of text) hash2 = Math.imul(hash2 ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash2 !== expected) throw Error("Blend ERP dependency drift: " + name);
  return { ...range, text };
}
function applyBlendERPDirectionalSource(source, functionRange) {
  if (typeof source !== "string" || typeof functionRange !== "function" || /\bblendERP/.test(source)) {
    throw Error("Unmodified blend ERP source and functionRange required");
  }
  if (PARENT_ERP_CANDIDATE_REVISION !== "positive-grazing-v3") throw Error("Parent ERP revision drift");
  pinnedRange(source, "globalReliefPointLocalTrace", 1243963490, functionRange);
  const parent = applyParentERPDirectionalSource(source, functionRange);
  pinnedRange(parent, "parentERPDirectionalTrace", 549025248, functionRange);
  const local = pinnedRange(parent, "globalReliefPointLocalTrace", 1243963490, functionRange);
  const anchor = "    let delta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight)) + parentSlope * outer * length(span);";
  if (local.text.split(anchor).length !== 2) throw Error("Point blend insertion anchor drift");
  return parent.slice(0, local.start) + local.text.replace(anchor, INSERT + anchor) + parent.slice(local.end);
}

// tools/candidates/solar-parent-erp.mjs
function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw Error("Solar parent ERP helper anchor drift");
  return source.replace(from, to);
}
function applySolarParentERPSource(source, functionRange) {
  if (typeof source !== "string" || typeof functionRange !== "function") throw TypeError("Solar parent ERP source and functionRange required");
  if (PARENT_ERP_CANDIDATE_REVISION !== "positive-grazing-v3") throw Error("Solar parent ERP revision drift");
  const parent = applyParentERPDirectionalSource(source, functionRange);
  const range = functionRange(parent, "parentERPDirectionalTrace");
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end <= range.start || range.end > parent.length || range.text !== parent.slice(range.start, range.end)) throw Error("Solar parent ERP helper range drift");
  let helper = range.text.replace(/\r\n/g, "\n"), hash2 = 2166136261;
  for (const c of helper) hash2 = Math.imul(hash2 ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash2 !== 549025248) throw Error("Solar parent ERP helper pin drift");
  helper = replaceOnce(
    helper,
    "  // Radius envelopes assume an exterior segment before its first root.\n  // Interior/near-band starts retain the original bound instead.",
    "  // Keep the positive-field guard; interior/near-band starts fall back."
  );
  helper = replaceOnce(
    helper,
    "  // Cost admission only: the old certified trace remains the fallback.\n  if (!(abs(direction.y) < 0.999999) || abs(dot(rd, direction)) > 0.05 * rdLen) { return invalid; }",
    `  if (!(abs(direction.y) < 0.999999)) { return invalid; }
  let currentHeight = globalReliefRadialAltitude(pos);
  if (!(abs(currentHeight) < 1e20 && currentHeight >= globalRelief[4] - 4.0
    && currentHeight <= globalRelief[5] + 4.0)) { return invalid; }`
  );
  helper = replaceOnce(
    helper,
    "  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;",
    "  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.999;"
  );
  helper = replaceOnce(
    helper,
    "  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;",
    "  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.001;"
  );
  return parent.slice(0, range.start) + helper + parent.slice(range.end);
}

// tools/candidates/solar-composed-erp.mjs
function applySolarComposedERPSource(source, range) {
  const blend = applyBlendERPDirectionalSource(source, range);
  const parent = applySolarParentERPSource(source, range);
  const target = range(blend, "parentERPDirectionalTrace"), replacement = range(parent, "parentERPDirectionalTrace");
  if (!target || !replacement || blend.slice(target.start, target.end) !== target.text || parent.slice(replacement.start, replacement.end) !== replacement.text) throw Error("Solar composed helper range drift");
  return blend.slice(0, target.start) + replacement.text + blend.slice(target.end);
}

// tools/candidates/solar-sky-body-directional.mjs
var FILE = "specular-solar-lighting.wgsl";
var ORIGINAL = Object.freeze({
  getSkyColorInternal: 2412983048,
  specularSolarLight: 103247256,
  globalReliefField: 1508487302,
  globalReliefPointLocalTrace: 1243963490,
  globalReliefTraceSample: 3397582559,
  intersectGlobalReliefDistance: 3008519314,
  intersectGravityBodyDistanceHit: 1047138860,
  intersectGravityBody: 3577793398
});
var CLONES = Object.freeze({
  parentERPDirectionalTrace: 3135755525,
  globalReliefPointLocalTrace: 3464041800,
  globalReliefTraceSample: 3206661389,
  intersectGlobalReliefDistance: 3008519314,
  intersectGravityBodyDistanceHit: 1047138860,
  intersectGravityBody: 3577793398
});
var BODY_CALL = "  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);";
var namespace = (name) => "solarSkyBody_" + name;
function pinned(source, name, hash2, range) {
  const r = range(source, name), token = `fn ${name}(`;
  if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0 || r.end <= r.start || r.end > source.length || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token) || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
    throw Error("Sky body directional range drift: " + name);
  }
  let value = 2166136261;
  for (const c of r.text) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
  if (value !== hash2) throw Error("Sky body directional source drift: " + name);
  return r;
}
function applySolarSkyBodyDirectionalSource(source, range) {
  if (typeof source !== "string" || source.length > 2 * 1024 * 1024 || typeof range !== "function" || /\bsolarSkyBody/.test(source)) throw TypeError("Unmodified Solar source required");
  let sky;
  for (const [name, hash2] of Object.entries(ORIGINAL)) {
    const r = pinned(source, name, hash2, range);
    if (name === "getSkyColorInternal") sky = r;
  }
  if (sky.text.split(BODY_CALL).length !== 2) throw Error("Sky body directional caller anchor drift");
  const composed = applySolarComposedERPSource(source, range);
  const cloned = [];
  for (const [name, hash2] of Object.entries(CLONES)) {
    let text = pinned(composed, name, hash2, range).text;
    for (const dependency of Object.keys(CLONES)) {
      text = text.replace(new RegExp(`\\b${dependency}(?=\\s*\\()`, "g"), namespace(dependency));
    }
    cloned.push(text);
  }
  const changedSky = sky.text.replace(
    BODY_CALL,
    BODY_CALL.replace("intersectGravityBody(", namespace("intersectGravityBody") + "(")
  );
  return source.slice(0, sky.start) + changedSky + source.slice(sky.end) + "\n\n" + cloned.join("\n\n") + "\n";
}
function applySolarSkyBodyDirectionalGraph(graph, range) {
  if (graph?.manifest?.entryPoint !== "specularMain" || graph.manifest.primaryWater !== false || graph.manifest.recordType !== "SpecularCompactPixel" || typeof graph?.files?.[FILE] !== "string") {
    throw TypeError("Dry SpecularSolarLighting graph required");
  }
  return { ...graph, files: { ...graph.files, [FILE]: applySolarSkyBodyDirectionalSource(graph.files[FILE], range) } };
}
export {
  applySolarSkyBodyDirectionalGraph,
  encodeAtmosphereWorkload,
  encodeSolarLeafWorkload,
  extractSpecularTileRays,
  installTransportWorkloadHost,
  summarizeSolarLeafWorkload
};

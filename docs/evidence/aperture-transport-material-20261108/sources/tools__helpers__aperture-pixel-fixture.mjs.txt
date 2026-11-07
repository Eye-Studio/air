import assert from 'node:assert/strict';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';
import { createPixelApertureDirect, createPixelApertureVisibility } from '../../shaders/webgpu/aperture-pixel-transport.mjs';

/** Controlled full-view Lab fixture. No submission, readback or resource destruction.
 * Borrowed scene/light resources remain fixed; CPU reference rays carry per-pixel origins.
 * The host requests device limits, captures errors and retires every registered resource. */
export async function createAperturePixelFixture({ device, h, params, width, height, sceneBuffers,
  sceneUniform, dummy, sampler, own, save } = {}) {
  assert.ok(device?.queue && typeof own === 'function');
  assert.ok(save === undefined || typeof save === 'function');
  assert.ok(sceneBuffers instanceof Map && dummy?.createView && sampler);
  assert.equal(params?.worldGeometry, false, 'CPU-camera reference is scoped to Lab, not world precision anchors');
  assert.equal(params.primaryWater, false); assert.equal(params.lineLighting, false);
  assert.equal(params.cloudTransport, false); assert.equal(params.primarySkyDeferred, false);
  assert.equal(params.maxSpheres, 32);
  for (const n of [width, height]) assert.ok(Number.isSafeInteger(n) && n > 0 && n <= device.limits.maxTextureDimension2D);
  assert.ok(width * height * 32 <= device.limits.maxStorageBufferBindingSize);
  assert.ok(device.limits.maxStorageTexturesPerShaderStage >= 7);
  for (const binding of [1, 6, 7, 12, 16, 17]) assert.ok(sceneBuffers.has(binding), `Missing scene binding ${binding}`);
  const ray = h.ray, builder = h.window.EngineDirectTransportBuilder;
  const graph = h.manifest.buildDirectTransportWGSL(ray, { ...params });
  assert.equal(graph.manifest.bytesPerPixel, 16); assert.equal(Object.keys(graph.files).length, 5);
  assert.equal(graph.manifest.tileABI?.group, 2); assert.equal(graph.manifest.tileABI?.binding, 1);
  const sampled = createPixelApertureDirect({ h, graph });
  const range = builder.functionRange;
  const replaceEntry = (source, entry, group) => {
    assert.doesNotMatch(source, new RegExp(`@group\\(${group}\\)`));
    const fn = range(source, entry).text;
    const pixel = entry === 'directMain' ? 'let pixel = glassTilePixel(gid);' : 'let pixel = proPixelCoord(gid);';
    const direction = 'let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);';
    assert.equal(fn.split(pixel).length, 2); assert.equal(fn.split(direction).length, 2);
    const camera = 'let camPos = uCamPos();'; assert.equal(fn.split(camera).length, 2);
    const getter = range(source, 'uCamPos').text;
    assert.equal(getter, 'fn uCamPos() -> vec3f { return u.camPosFov.xyz; }');
    const replaced = fn.replace(camera, 'qaPixelOrigin = qaFrameRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].origin.xyz;\n  ' + camera)
      .replace(direction, 'let rd = qaFrameRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].direction.xyz;');
    // This reference is Lab-only: all camera consumers may use this origin;
    // world precision anchors must never use this override.
    return `struct QaOpticalRay { origin: vec4f, direction: vec4f }
@group(${group}) @binding(0) var<storage, read> qaFrameRays: array<QaOpticalRay>;
var<private> qaPixelOrigin: vec3f;\n`
      + source.replace(getter, 'fn uCamPos() -> vec3f { return qaPixelOrigin; }').replace(fn, replaced);
  };
  const referenceFiles = Object.fromEntries(Object.entries(graph.files).map(([file, code]) => [file, replaceEntry(code, 'directMain', 3)]));
  const trace = h.manifest.buildRayPassWGSL(ray, 'trace', { ...params });
  const visibilitySources = {
    sampled: createPixelApertureVisibility({ h, params }),
    reference: replaceEntry(trace, 'traceMain', 2),
  };
  const register = r => { own(r); return r; };
  const buffer = (data, usage) => {
    const resource = register(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
    if (typeof data !== 'number') device.queue.writeBuffer(resource, 0, data);
    return resource;
  };
  const texture = (format, size = [width, height], extra = 0) => register(device.createTexture({ size, format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | extra }));
  const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
    visibility: GPUShaderStage.COMPUTE,
    ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
      : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }),
  })) });
  const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'];
  const primary = formats.map(format => texture(format)), hdr = texture('rgba16float');
  const primaryLayout = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding,
    visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } })) });
  const effectsLayout = device.createBindGroupLayout({ entries: [...formats.map((format, binding) => ({ binding,
    visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'read-only' } })),
  { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } }] });
  const sampleLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
  const referenceLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
  ] });
  const records = buffer(width * height * 16, GPUBufferUsage.STORAGE);
  const tile = buffer(new Uint32Array([0, 0, width, height]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const continuationLayouts = {}, continuationGroups = {};
  for (const access of ['read', 'read_write']) {
    continuationLayouts[access] = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: access === 'read' ? 'read-only-storage' : 'storage' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    ] });
    continuationGroups[access] = device.createBindGroup({ layout: continuationLayouts[access], entries: [
      { binding: 0, resource: { buffer: records } }, { binding: 1, resource: { buffer: tile } },
    ] });
  }
  const maskSize = [Math.ceil(width / 8), Math.ceil(height / 8)];
  const demand = register(device.createTexture({ size: maskSize, format: 'r32uint',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
  const mask = new Uint32Array(maskSize[0] * maskSize[1]).fill(1);
  device.queue.writeTexture({ texture: demand }, mask, { bytesPerRow: maskSize[0] * 4 }, maskSize);
  const primaryGroup = device.createBindGroup({ layout: primaryLayout,
    entries: primary.map((t, binding) => ({ binding, resource: t.createView() })) });
  const effectsGroup = device.createBindGroup({ layout: effectsLayout, entries: [
    ...primary.map((t, binding) => ({ binding, resource: t.createView() })), { binding: 4, resource: hdr.createView() },
  ] });
  function uniformCopy(bytes) {
    assert.ok(bytes instanceof Uint8Array && !(bytes.buffer instanceof SharedArrayBuffer));
    assert.equal(bytes.byteLength, 512);
    const copy = Buffer.from(bytes);
    assert.equal(copy.readFloatLE(0), width); assert.equal(copy.readFloatLE(4), height);
    assert.equal(copy.readFloatLE(8), 0, 'Fixture is full-view local, not stereo/subrect');
    for (let word = 0; word < 124; word++) assert.ok(Number.isFinite(copy.readFloatLE(word * 4)));
    return copy;
  }
  function sceneGroup(bytes) {
    const u = buffer(bytes, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    return device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
      resource: binding === 0 ? { buffer: u } : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) }
        : binding === 2 ? sampler : dummy.createView(),
    })) });
  }
  const nominalBytes = uniformCopy(sceneUniform), nominalGroup = sceneGroup(nominalBytes);
  const compileMs = {}, banks = {};
  async function compile(code, entryPoint, layouts, label) {
    if (save) await save(label + '.wgsl', Buffer.from(code));
    const start = performance.now(); let pipeline, failure;
    device.pushErrorScope('validation');
    try {
      const module = device.createShaderModule({ code });
      const info = await module.getCompilationInfo(); assert.deepEqual(info.messages.filter(m => m.type === 'error'), [], label);
      pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint } });
    } catch (error) { failure = error; }
    const validation = await device.popErrorScope();
    if (failure || validation) throw new AggregateError([...(failure ? [failure] : []), ...(validation ? [validation] : [])], label);
    compileMs[label] = performance.now() - start; return pipeline;
  }
  for (const kind of ['sampled', 'reference']) {
    const opticalLayout = kind === 'sampled' ? sampleLayout : referenceLayout;
    const visibility = await compile(visibilitySources[kind], kind === 'sampled' ? 'apertureVisibilityMain' : 'traceMain',
      [g0, primaryLayout, opticalLayout], `${kind}-visibility`);
    const stages = [];
    for (const [file, code] of Object.entries(kind === 'sampled' ? sampled.files : referenceFiles)) {
      const access = /var<storage,\s*read> directStageRecords/.test(code) ? 'read' : 'read_write';
      stages.push({ access, pipeline: await compile(code, 'directMain', [g0, effectsLayout, continuationLayouts[access], opticalLayout], `${kind}-${file}`) });
    }
    banks[kind] = { visibility, stages };
  }
  return { primary, demand, hdr, compileMs,
    encode(encoder, { sampleIndex, count, seed = 0, reference = false, rays, uniform = sceneUniform } = {}) {
      assert.ok(encoder?.beginComputePass); assert.equal(typeof reference, 'boolean');
      const packet = packAperturePixelFrame({ sampleIndex, count, seed, enabled: true });
      const bytes = uniformCopy(uniform);
      const scene = bytes.equals(nominalBytes) ? nominalGroup : sceneGroup(bytes);
      let group;
      if (reference) {
        assert.ok(bytes.equals(nominalBytes), 'CPU-ray reference keeps scene/light/precision metadata unchanged');
        assert.ok(rays instanceof Float32Array && !(rays.buffer instanceof SharedArrayBuffer));
        assert.equal(rays.length, width * height * 8);
        for (let p = 0; p < width * height; p++) {
          assert.ok(rays.subarray(p * 8, p * 8 + 8).every(Number.isFinite));
          assert.ok(Math.hypot(...rays.subarray(p * 8 + 4, p * 8 + 7)) > 0);
        }
        group = device.createBindGroup({ layout: referenceLayout, entries: [
          { binding: 0, resource: { buffer: buffer(Float32Array.from(rays), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } },
        ] });
      } else {
        assert.ok(bytes.equals(nominalBytes), 'Sampled fixture must keep nominal precision/camera frame');
        group = device.createBindGroup({ layout: sampleLayout, entries: [
          { binding: 0, resource: { buffer: buffer(packet, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
          { binding: 1, resource: demand.createView() },
        ] });
      }
      const bank = banks[reference ? 'reference' : 'sampled'];
      const pass = encoder.beginComputePass({ label: reference ? 'reference-visibility' : 'sampled-visibility' });
      try {
        pass.setPipeline(bank.visibility); pass.setBindGroup(0, scene); pass.setBindGroup(1, primaryGroup); pass.setBindGroup(2, group);
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
      } finally { pass.end(); }
      for (const stage of bank.stages) {
        const p = encoder.beginComputePass({ label: reference ? 'reference-direct' : 'sampled-direct' });
        try {
          p.setPipeline(stage.pipeline); p.setBindGroup(0, scene); p.setBindGroup(1, effectsGroup);
          p.setBindGroup(2, continuationGroups[stage.access]); p.setBindGroup(3, group);
          p.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        } finally { p.end(); }
      }
    },
  };
}

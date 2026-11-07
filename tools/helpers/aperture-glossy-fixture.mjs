import assert from 'node:assert/strict';
import { createLensStateGlossy } from '../../shaders/webgpu/aperture-lens-glossy.mjs';
import { adaptOpticalCameraStage } from '../../shaders/webgpu/optical-stage-camera.mjs';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';

/** Lab-only control banks. Submit/read back before reusing the poisoned records. */
export async function createApertureGlossyFixture({ device, h, params, width, height,
  sceneBuffers, uniform, dummy, sampler, own, save }) {
  assert.equal(params.worldGeometry, false);
  const canonical = h.manifest.buildGlossyTransportWGSL(h.ray, params);
  const compact = createLensStateGlossy({ h, graph: canonical, params });
  const range = h.window.EngineGlossyTransportBuilder.functionRange;
  const oldFiles = {}, reference = {}, wrong = {};
  for (const [i, name] of canonical.manifest.stages.entries()) {
    const phase = canonical.manifest.stageOrder[i];
    const code = canonical.files[name];
    oldFiles[name] = adaptOpticalCameraStage({ h, source: code, params, entryPoint: 'glossyMain',
      laneCount: canonical.manifest.dispatchWorkgroupsZ[phase] });
    const entry = range(code, 'glossyMain').text;
    const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    assert.equal(entry.split(bounds).length, 2);
    const main = entry.replace(bounds, bounds + '\n  qaGlossyOrigin = qaGlossyRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].origin.xyz;')
      .replace('proCameraRay(baseUv, vec2f(0.0), 0.0)', 'qaGlossyRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].direction.xyz');
    const source = /\bfn\s+uCamPos\s*\(/.test(code) ? code.replace(range(code, 'uCamPos').text,
      'fn uCamPos() -> vec3f { return qaGlossyOrigin; }') : code;
    reference[name] = `struct QaGlossyRay { origin:vec4f, direction:vec4f }
@group(3) @binding(0) var<storage,read> qaGlossyRays:array<QaGlossyRay>;
var<private> qaGlossyOrigin:vec3f;
` + source.replace(entry, main);
  }
  for (const [name, code] of Object.entries(compact.files)) {
    assert.equal(code.split('apertureStateLens = opticalStoredLens;').length, 2);
    wrong[name] = code.replace('apertureStateLens = opticalStoredLens;', 'apertureStateLens = vec2f(0.0);');
  }
  const buffer = (data, usage) => {
    const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }); own(b);
    if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
  };
  const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
    ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
      : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
  const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
    resource: binding === 0 ? { buffer: buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) }
      : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
  const g1 = device.createBindGroupLayout({ entries: [0, 1, 2, 3, 8, 9].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
    storageTexture: { format: binding === 0 ? 'rgba32float' : 'rgba16float', access: binding === 8 ? 'write-only' : 'read-only' } })) });
  const tile = buffer(new Uint32Array([0, 0, width, height]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const layouts = Object.fromEntries(['read', 'read_write'].map(access => [access, device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: access === 'read' ? 'read-only-storage' : 'storage' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
  ] })]));
  const optical = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
  const cpu = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
  const banks = {}, compileMs = {}, records = {};
  for (const [name, graph] of Object.entries({ actual: compact, original: { ...canonical, files: oldFiles },
    reference: { ...canonical, files: reference }, wrong: { ...compact, files: wrong } })) {
    const size = width * height * graph.manifest.bytesPerPixel;
    assert.ok(size <= device.limits.maxStorageBufferBindingSize);
    const data = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    records[name] = { data, size, poison: new Uint32Array(size / 4).fill(0x7fc0a111) };
    const groups = Object.fromEntries(Object.entries(layouts).map(([access, layout]) => [access,
      device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: data } }, { binding: 1, resource: { buffer: tile } }] })]));
    banks[name] = [];
    for (const [i, file] of graph.manifest.stages.entries()) {
      const code = graph.files[file]; await save(`${name}-${file}`, Buffer.from(code));
      const start = performance.now(), module = device.createShaderModule({ code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const access = /var<storage,\s*read> glossyStageRecords/.test(code) ? 'read' : 'read_write';
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, layouts[access], name === 'reference' ? cpu : optical] }),
        compute: { module, entryPoint: 'glossyMain' } });
      compileMs[name + '-' + file] = performance.now() - start;
      banks[name].push({ pipeline, group: groups[access], z: graph.manifest.dispatchWorkgroupsZ[graph.manifest.stageOrder[i]] });
    }
  }
  return { compileMs, recordBytes: Object.fromEntries(Object.entries(records).map(([n, r]) => [n, r.size])),
    recordBuffer: (name = 'actual') => records[name].data,
    encode(encoder, { name = 'actual', fixture, input, target, sequence, rays }) {
      device.queue.writeBuffer(records[name].data, 0, records[name].poison);
      const entries = fixture.primary.map((t, binding) => ({ binding, resource: t.createView() }));
      entries.push({ binding: 8, resource: target.createView() }, { binding: 9, resource: input.createView() });
      const primaryGroup = device.createBindGroup({ layout: g1, entries });
      const group = name === 'reference'
        ? device.createBindGroup({ layout: cpu, entries: [{ binding: 0, resource: { buffer: buffer(rays, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } }] })
        : device.createBindGroup({ layout: optical, entries: [
          { binding: 0, resource: { buffer: buffer(packAperturePixelFrame({ ...sequence, enabled: true }), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
          { binding: 1, resource: fixture.demand.createView() },
        ] });
      for (const stage of banks[name]) {
        const p = encoder.beginComputePass();
        try { p.setPipeline(stage.pipeline); p.setBindGroup(0, sceneGroup); p.setBindGroup(1, primaryGroup);
          p.setBindGroup(2, stage.group); p.setBindGroup(3, group);
          p.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), stage.z);
        } finally { p.end(); }
      }
    } };
}

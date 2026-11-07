import assert from 'node:assert/strict';
import { createLensStateSpecular } from '../../shaders/webgpu/aperture-lens-specular.mjs';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';

/** Bounded Lab-only staged transport fixture. No submit or implicit resource waits. */
export async function createApertureSpecularFixture({ device, h, params, width, height, sceneBuffers, uniform, dummy, sampler, own, save }) {
  assert.equal(params.worldGeometry, false);
  const range = h.window.EngineSpecularTransportBuilder.functionRange;
  const canonical = h.manifest.buildSpecularTransportWGSL(h.ray, params);
  const actual = createLensStateSpecular({ h, graph: canonical, params });
  const reference = {}, wrong = {};
  for (const [name, code] of Object.entries(canonical.files)) {
    const entry = range(code, 'specularMain').text;
    const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
    assert.equal(entry.split(bounds).length, 2);
    let main = entry.replace(bounds, bounds + '\n  qaSpecularOrigin = qaSpecularRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].origin.xyz;');
    main = main.replace('proCameraRay(baseUv, vec2f(0.0), 0.0)', 'qaSpecularRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].direction.xyz');
    let source = code;
    if (/\bfn\s+uCamPos\s*\(/.test(code)) source = source.replace(range(code, 'uCamPos').text,
      'fn uCamPos() -> vec3f { return qaSpecularOrigin; }');
    reference[name] = `struct QaSpecularRay { origin:vec4f, direction:vec4f }
@group(3) @binding(0) var<storage,read> qaSpecularRays:array<QaSpecularRay>;
var<private> qaSpecularOrigin:vec3f;
` + source.replace(entry, main);
    assert.equal(actual.files[name].split('apertureStateLens = storedLens;').length, 2);
    wrong[name] = actual.files[name].replace('apertureStateLens = storedLens;', 'apertureStateLens = vec2f(0.0);');
  }
  const buffer = (data, usage) => {
    const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }); own(b);
    if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
  };
  const recordBytes = width * height * canonical.manifest.bytesPerPixel;
  assert.ok(recordBytes <= device.limits.maxStorageBufferBindingSize);
  const records = buffer(recordBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
  const poison = new Uint32Array(recordBytes / 4).fill(0x7fc0a111);
  const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
    ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
      : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
  const sceneUniform = buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
    resource: binding === 0 ? { buffer: sceneUniform } : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
  const g1 = device.createBindGroupLayout({ entries: [0, 1, 2, 3, 4, 8, 9].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
    storageTexture: { format: binding === 0 ? 'rgba32float' : 'rgba16float', access: binding === 9 ? 'write-only' : 'read-only' } })) });
  const tile = buffer(new Uint32Array([0, 0, width, height]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const continuations = {}, continuationGroups = {};
  for (const access of ['read', 'read_write']) {
    continuations[access] = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: access === 'read' ? 'read-only-storage' : 'storage' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    ] });
    continuationGroups[access] = device.createBindGroup({ layout: continuations[access], entries: [
      { binding: 0, resource: { buffer: records } }, { binding: 1, resource: { buffer: tile } },
    ] });
  }
  const optical = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
  const cpu = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
  const banks = {}, compileMs = {};
  for (const [kind, files] of Object.entries({ actual: actual.files, reference, wrong })) {
    banks[kind] = [];
    for (const [name, code] of Object.entries(files)) {
      await save(`${kind}-${name}`, Buffer.from(code)); const start = performance.now();
      const access = /var<storage,\s*read> specularStageRecords/.test(code) ? 'read' : 'read_write';
      const module = device.createShaderModule({ code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, continuations[access], kind === 'reference' ? cpu : optical] }),
        compute: { module, entryPoint: 'specularMain' } });
      compileMs[kind + '-' + name] = performance.now() - start; banks[kind].push({ pipeline, access });
    }
  }
  return { compileMs, recordBytes, encode(encoder, { name = 'actual', fixture, target, sequence, rays }) {
    device.queue.writeBuffer(records, 0, poison);
    const entries = fixture.primary.map((t, binding) => ({ binding, resource: t.createView() }));
    entries.push({ binding: 4, resource: fixture.hdr.createView() }, { binding: 8, resource: fixture.hdr.createView() }, { binding: 9, resource: target.createView() });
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
        p.setBindGroup(2, continuationGroups[stage.access]); p.setBindGroup(3, group);
        p.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
      } finally { p.end(); }
    }
  } };
}

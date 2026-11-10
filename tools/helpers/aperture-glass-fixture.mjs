import assert from 'node:assert/strict';
import { createPixelApertureVisibility, createPixelApertureDirect } from '../../shaders/webgpu/aperture-pixel-transport.mjs';
import { createLensStateGlass } from '../../shaders/webgpu/aperture-lens-glass.mjs';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';
import { createGlassCpuCameraReference } from './glass-cpu-camera-reference.mjs';

/** World-enabled primary and actual Glass. No fabricated ring-tagged Gbuffer. */
export async function createApertureGlassFixture({ device, h, params, width, height,
  sceneBuffers, uniform, dummy, sampler, own, save, glassVariants }) {
  assert.equal(params.worldGeometry, true); assert.equal(params.primaryWater, false);
  const buffer = (data, usage) => {
    const b = device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }); own(b);
    if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
  };
  const texture = (format, size = [width, height]) => {
    const t = device.createTexture({ size, format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING
      | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }); own(t); return t;
  };
  const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'];
  const primary = formats.map(f => texture(f)), hdr = texture('rgba16float'), target = texture('rgba16float');
  const demand = texture('r32uint', [Math.ceil(width / 8), Math.ceil(height / 8)]);
  device.queue.writeTexture({ texture: demand }, new Uint32Array(Math.ceil(width / 8) * Math.ceil(height / 8)).fill(1),
    { bytesPerRow: Math.ceil(width / 8) * 4 }, [Math.ceil(width / 8), Math.ceil(height / 8)]);
  const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
    ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
      : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
  const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
    resource: binding === 0 ? { buffer: buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) }
      : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
  const storageEntry = (binding, format, access) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access } });
  const primaryLayout = device.createBindGroupLayout({ entries: formats.map((f, b) => storageEntry(b, f, 'write-only')) });
  const directLayout = device.createBindGroupLayout({ entries: [...formats.map((f, b) => storageEntry(b, f, 'read-only')),
    storageEntry(4, 'rgba16float', 'write-only')] });
  const glassLayout = device.createBindGroupLayout({ entries: [...formats.map((f, b) => storageEntry(b, f, 'read-only')),
    storageEntry(4, 'rgba16float', 'read-only'), storageEntry(8, 'rgba16float', 'write-only')] });
  const hitEntries = primary.map((t, binding) => ({ binding, resource: t.createView() }));
  const primaryGroup = device.createBindGroup({ layout: primaryLayout, entries: hitEntries });
  const directGroup = device.createBindGroup({ layout: directLayout, entries: [...hitEntries, { binding: 4, resource: hdr.createView() }] });
  const glassGroup = device.createBindGroup({ layout: glassLayout, entries: [...hitEntries,
    { binding: 4, resource: hdr.createView() }, { binding: 8, resource: target.createView() }] });
  const opticalLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
  const cpuLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
  const tile = buffer(new Uint32Array([0, 0, width, height]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const recordLayouts = Object.fromEntries(['read', 'read_write'].map(access => [access, device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: access === 'read' ? 'read-only-storage' : 'storage' } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
  ] })]));
  const makeRecords = bytes => {
    assert.ok(bytes <= device.limits.maxStorageBufferBindingSize);
    const data = buffer(bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    return { data, poison: new Uint32Array(bytes / 4).fill(0x7fc0a111), groups: Object.fromEntries(Object.entries(recordLayouts).map(([access, layout]) =>
      [access, device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: data } }, { binding: 1, resource: { buffer: tile } }] })])) };
  };
  const compileMs = {};
  const compile = async (name, code, entryPoint, bindGroupLayouts) => {
    await save(name + '.wgsl', Buffer.from(code)); const start = performance.now();
    const module = device.createShaderModule({ code });
    assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
    const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts }), compute: { module, entryPoint } });
    compileMs[name] = performance.now() - start; return pipeline;
  };
  const trace = await compile('primary', createPixelApertureVisibility({ h, params }), 'apertureVisibilityMain', [g0, primaryLayout, opticalLayout]);
  const directGraph = createPixelApertureDirect({ h, graph: h.manifest.buildDirectTransportWGSL(h.ray, params) });
  const directRecords = makeRecords(width * height * 16), directStages = [];
  for (const [name, code] of Object.entries(directGraph.files)) {
    const access = /var<storage,\s*read> directStageRecords/.test(code) ? 'read' : 'read_write';
    directStages.push({ pipeline: await compile('direct-' + name, code, 'directMain', [g0, directLayout, recordLayouts[access], opticalLayout]), access });
  }
  const canonical = h.manifest.buildGlassTransportWGSL(h.ray, params);
  const actual = createLensStateGlass({ h, graph: canonical, params });
  let variants;
  if(glassVariants===undefined){
    const reference = createGlassCpuCameraReference({ h, graph: canonical, params });
    const wrong = Object.fromEntries(Object.entries(actual.files).map(([name, code]) => {
      assert.equal(code.split('apertureStateLens = opticalStoredLens;').length, 2);
      return [name, code.replace('apertureStateLens = opticalStoredLens;', 'apertureStateLens = vec2f(0.0);')];
    }));
    variants={actual:actual.files,reference:reference.files,wrong};
  }else{
    assert.ok(glassVariants&&typeof glassVariants==='object'&&!Array.isArray(glassVariants));
    const entries=Object.entries(glassVariants);assert.ok(entries.length>=1&&entries.length<=4);
    variants=Object.fromEntries(entries.map(([name,transform])=>{
      assert.match(name,/^[a-z][a-z0-9-]*$/);assert.notEqual(name,'reference');
      assert.ok(transform===null||typeof transform==='function');
      return [name,createLensStateGlass({h,graph:canonical,params,sourceTransform:transform??undefined}).files];
    }));
  }
  const records = makeRecords(width * height * 1104), banks = {};
  for (const [kind, files] of Object.entries(variants)) {
    banks[kind] = [];
    for (const [i, name] of actual.manifest.stages.entries()) {
      const code = files[name], access = /var<storage,\s*read> glassStageRecords/.test(code) ? 'read' : 'read_write';
      banks[kind].push({ access, z: [1, 1, 3, 3, 1][i], pipeline: await compile(kind + '-' + name, code, 'glassMain',
        [g0, glassLayout, recordLayouts[access], kind === 'reference' ? cpuLayout : opticalLayout]) });
    }
  }
  const opticalGroup = sequence => device.createBindGroup({ layout: opticalLayout, entries: [
    { binding: 0, resource: { buffer: buffer(packAperturePixelFrame({ ...sequence, enabled: true }), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
    { binding: 1, resource: demand.createView() },
  ] });
  const dispatch = (encoder, pipeline, group1, recordGroup, finalGroup, z = 1) => {
    const p = encoder.beginComputePass();
    try { p.setPipeline(pipeline); p.setBindGroup(0, sceneGroup); p.setBindGroup(1, group1);
      if (recordGroup) { p.setBindGroup(2, recordGroup); p.setBindGroup(3, finalGroup); }
      else p.setBindGroup(2, finalGroup);
      p.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), z);
    } finally { p.end(); }
  };
  return { primary, hdr, target, compileMs, recordBytes: width * height * 1104, recordBuffer: records.data,
    encodePrimary(encoder, sequence) {
      const optical = opticalGroup(sequence);
      dispatch(encoder, trace, primaryGroup, null, optical);
      for (const stage of directStages) dispatch(encoder, stage.pipeline, directGroup, directRecords.groups[stage.access], optical);
    },
    encodeGlass(encoder, { name = 'actual', sequence, rays }) {
      if(!banks[name])throw Error('Unknown Glass fixture variant: '+name);
      device.queue.writeBuffer(records.data, 0, records.poison);
      const group = name === 'reference' ? device.createBindGroup({ layout: cpuLayout, entries: [
        { binding: 0, resource: { buffer: buffer(rays, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } },
      ] }) : opticalGroup(sequence);
      for (const stage of banks[name]) dispatch(encoder, stage.pipeline, glassGroup, records.groups[stage.access], group, stage.z);
    } };
}

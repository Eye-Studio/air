import assert from 'node:assert/strict';
import { createLensStateEffect } from '../../shaders/webgpu/aperture-lens-effects.mjs';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';

/** Controlled Lab transport check; host owns submission, readback and retirement. */
export async function createApertureIndirectFixture({ device, h, params, sceneBuffers, uniform, dummy, sampler, own, save }) {
  assert.equal(params.worldGeometry, false);
  const range = h.window.EngineDirectTransportBuilder.functionRange;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', params);
  const actual = createLensStateEffect({ h, source: canonical, entryPoint: 'indirectMain', params });
  const entry = range(canonical, 'indirectMain').text, camera = 'let camPos = uCamPos();';
  assert.equal(entry.split(camera).length, 2);
  const replaced = entry.replace(camera,
    'qaEffectOrigin = qaEffectRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].origin.xyz;\n  ' + camera)
    .replace('let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);',
      'let rd = qaEffectRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].direction.xyz;');
  const getter = range(canonical, 'uCamPos').text;
  const reference = `struct QaEffectRay { origin: vec4f, direction: vec4f }
@group(2) @binding(0) var<storage, read> qaEffectRays: array<QaEffectRay>;
var<private> qaEffectOrigin: vec3f;
` + canonical.replace(getter, 'fn uCamPos() -> vec3f { return qaEffectOrigin; }').replace(entry, replaced);
  assert.equal(actual.split('apertureStateLens = storedLens;').length, 2);
  const wrong = actual.replace('apertureStateLens = storedLens;', 'apertureStateLens = vec2f(0.0);');
  const makeBuffer = (data, usage) => {
    const b = device.createBuffer({ size: data.byteLength, usage }); own(b); device.queue.writeBuffer(b, 0, data); return b;
  };
  const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
    ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
      : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
  const sceneUniform = makeBuffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
    resource: binding === 0 ? { buffer: sceneUniform } : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
  const g1 = device.createBindGroupLayout({ entries: [0, 1, 2, 3, 8, 9].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
    storageTexture: { format: binding === 0 ? 'rgba32float' : 'rgba16float', access: binding === 9 ? 'write-only' : 'read-only' } })) });
  const optical = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
  const cpu = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
  const pipelines = {}, compileMs = {};
  for (const [name, source] of Object.entries({ actual, reference, wrong })) {
    await save(`indirect-${name}.wgsl`, Buffer.from(source));
    const start = performance.now(), module = device.createShaderModule({ code: source });
    assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
    pipelines[name] = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, name === 'reference' ? cpu : optical] }),
      compute: { module, entryPoint: 'indirectMain' } }); compileMs[name] = performance.now() - start;
  }
  return { compileMs, encode(encoder, { name = 'actual', fixture, target, sequence, rays }) {
    const entries = fixture.primary.map((t, binding) => ({ binding, resource: t.createView() }));
    entries.push({ binding: 8, resource: fixture.hdr.createView() }, { binding: 9, resource: target.createView() });
    const primaryGroup = device.createBindGroup({ layout: g1, entries });
    const group = name === 'reference'
      ? device.createBindGroup({ layout: cpu, entries: [{ binding: 0, resource: { buffer: makeBuffer(rays, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } }] })
      : device.createBindGroup({ layout: optical, entries: [
        { binding: 0, resource: { buffer: makeBuffer(packAperturePixelFrame({ ...sequence, enabled: true }), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
        { binding: 1, resource: fixture.demand.createView() },
      ] });
    const p = encoder.beginComputePass();
    try { p.setPipeline(pipelines[name]); p.setBindGroup(0, sceneGroup); p.setBindGroup(1, primaryGroup); p.setBindGroup(2, group);
      p.dispatchWorkgroups(Math.ceil(fixture.hdr.width / 8), Math.ceil(fixture.hdr.height / 8));
    } finally { p.end(); }
  } };
}

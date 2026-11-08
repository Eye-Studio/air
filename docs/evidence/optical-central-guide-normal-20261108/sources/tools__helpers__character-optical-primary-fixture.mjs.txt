import assert from 'node:assert/strict';
import { createPixelApertureVisibility } from '../../shaders/webgpu/aperture-pixel-transport.mjs';
import { withApertureLensState } from '../../shaders/webgpu/aperture-lens-state.mjs';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';
import { decodeHalf } from '../dof-prefilter-gpu.mjs';
import { cameraRay } from '../dof-occlusion-reference.mjs';
import { opticalFrameScene as scene } from '../aperture-frame-reference.mjs';

/** Actual full character through primary optics, no late raster overlay or proxies. */
export async function runCharacterOpticalPrimary({ device, h: base, pose, textureViews, own, save }) {
  device.pushErrorScope('validation');
  const h = withApertureLensState(base), W = scene.width, H = scene.height;
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
    cloudTransport: false, primarySkyDeferred: false };
  const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'];
  const buffer = (data, usage) => {
    const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
    if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
  };
  const uniform = new Float32Array(128); uniform[0] = W; uniform[1] = H; uniform[7] = 60;
  uniform[10] = scene.apertureDiameter; uniform[11] = scene.focusDistance;
  uniform[74] = 1; uniform[76] = 1; uniform[81] = 1; uniform[83] = 1; uniform[96] = 1;
  uniform[98] = -pose.packet.nodeCount; uniform[99] = pose.packet.triangleOffset;
  await save('optical-uniform.bin', uniform);
  const sceneBuffers = new Map([[0, buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)],
    [7, buffer(pose.packet.data, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)]]);
  for (const [binding, bytes] of [[1, 2048], [6, 96], [12, 48], [16, 64], [17, 128]])
    sceneBuffers.set(binding, buffer(new Uint8Array(bytes), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST));
  const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
  device.queue.writeTexture({ texture: dummy }, new Uint8Array([128, 128, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
  const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
    ...(sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
      : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
  const group0 = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
    resource: sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
      : textureViews.find(t => t.binding === binding)?.resource ?? dummy.createView() })) });
  const targets = formats.map(format => own(device.createTexture({ size: [W, H], format,
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC })));
  const g1 = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
    storageTexture: { format, access: 'write-only' } })) });
  const group1 = device.createBindGroup({ layout: g1, entries: targets.map((t, binding) => ({ binding, resource: t.createView() })) });
  const g2 = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
  const cpuLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
  const sequence = { sampleIndex: 0, count: 4, seed: 0, enabled: true };
  const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
  device.queue.writeTexture({ texture: demand }, new Uint32Array(W * H / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
  const optical = device.createBindGroup({ layout: g2, entries: [
    { binding: 0, resource: { buffer: buffer(packAperturePixelFrame(sequence), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
    { binding: 1, resource: demand.createView() },
  ] });
  const actualCode = createPixelApertureVisibility({ h, params });
  const wrongCode = h.manifest.buildRayPassWGSL(h.ray, 'trace', params);
  const range = h.window.EngineDirectTransportBuilder.functionRange, entry = range(wrongCode, 'traceMain').text;
  assert.equal(entry.split('let camPos = uCamPos();').length, 2);
  assert.equal(entry.split('proCameraRay(baseUv, vec2f(0.0), 0.0)').length, 2);
  const cpuCode = `struct QaCharacterOpticalRay { origin:vec4f,direction:vec4f }
@group(2) @binding(0) var<storage,read> qaCharacterOpticalRays:array<QaCharacterOpticalRay>;
` + wrongCode.replace(entry, entry.replace('let camPos = uCamPos();',
    'let qaRay = qaCharacterOpticalRays[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)];\n  let camPos = qaRay.origin.xyz;')
    .replace('proCameraRay(baseUv, vec2f(0.0), 0.0)', 'qaRay.direction.xyz'));
  const compile = async (name, code, entryPoint, group2) => {
    await save(`optical-${name}.wgsl`, code); const module = device.createShaderModule({ code });
    assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
    return device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, ...(group2 ? [group2] : [])] }), compute: { module, entryPoint } });
  };
  const actualPipeline = await compile('actual', actualCode, 'apertureVisibilityMain', g2);
  const referencePipeline = await compile('reference', cpuCode, 'traceMain', cpuLayout);
  const wrongPipeline = await compile('wrong', wrongCode, 'traceMain', null);
  assert.equal(await device.popErrorScope(), null, 'Optical primary resource and pipeline creation');
  const render = async (name, pipeline, group2) => {
    device.pushErrorScope('validation');
    const encoder = device.createCommandEncoder(), p = encoder.beginComputePass();
    try { p.setPipeline(pipeline); p.setBindGroup(0, group0); p.setBindGroup(1, group1); if (group2) p.setBindGroup(2, group2); p.dispatchWorkgroups(W / 8, H / 8); } finally { p.end(); }
    const reads = formats.map((format, i) => {
      const bytesPerPixel = format === 'rgba32float' ? 16 : 8, bytesPerRow = W * bytesPerPixel;
      const rb = buffer(bytesPerRow * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      encoder.copyTextureToBuffer({ texture: targets[i] }, { buffer: rb, bytesPerRow }, [W, H]); return rb;
    });
    device.queue.submit([encoder.finish()]); const result = [];
    for (const [i, rb] of reads.entries()) {
      await rb.mapAsync(GPUMapMode.READ); let raw;
      try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
      await save(`optical-${name}-hit${i}.bin`, raw); result.push(raw);
    }
    assert.equal(await device.popErrorScope(), null, `Optical ${name} dispatch validation`);
    for (let p = 0; p < W * H; p++) assert.notEqual(result[0].readFloatLE(p * 16 + 12), 0, 'Every optical primary pixel must be written');
    return result;
  };
  const actual = await render('actual', actualPipeline, optical), rays = new Float32Array(W * H * 8);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, lens = [4, 6].map(c => decodeHalf(actual[3].readUInt16LE(p * 8 + c)));
    const ray = cameraRay(x, y, lens, scene); rays.set([...ray.origin, 0, ...ray.direction, 0], p * 8);
  }
  await save('optical-reference-rays.bin', rays);
  const cpu = device.createBindGroup({ layout: cpuLayout, entries: [{ binding: 0, resource: { buffer: buffer(rays, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } }] });
  const reference = await render('reference', referencePipeline, cpu), wrong = await render('wrong', wrongPipeline, null);
  let characterPixels = 0, wrongSilhouettePixels = 0, maximumDistanceError = 0, maximumMaterialError = 0;
  for (let p = 0; p < W * H; p++) {
    const character = raw => (Math.round(decodeHalf(raw[2].readUInt16LE(p * 8 + 4))) & 2) !== 0;
    assert.equal(character(actual), character(reference), `Optical primary silhouette pixel${p}`);
    if (character(actual)) characterPixels++;
    if (character(actual) !== character(wrong)) wrongSilhouettePixels++;
    maximumDistanceError = Math.max(maximumDistanceError, Math.abs(actual[0].readFloatLE(p * 16 + 12) - reference[0].readFloatLE(p * 16 + 12)));
    for (const i of [1, 2, 3]) for (let c = 0; c < (i === 3 ? 2 : 4); c++) {
      const a = decodeHalf(actual[i].readUInt16LE(p * 8 + c * 2)), b = decodeHalf(reference[i].readUInt16LE(p * 8 + c * 2));
      assert.ok(Number.isFinite(a) && Number.isFinite(b)); maximumMaterialError = Math.max(maximumMaterialError, Math.abs(a - b));
    }
  }
  assert.ok(characterPixels > 100 && wrongSilhouettePixels > 100);
  assert.ok(maximumDistanceError <= .0001 && maximumMaterialError <= .004);
  return { size: [W, H], sequence, characterPixels, wrongSilhouettePixels, maximumDistanceError, maximumMaterialError,
    raySubsetTriangles: 0, lateRaster: false, fullMeshTriangles: pose.triangleCount };
}

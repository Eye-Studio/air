import { createResourceSnapshot } from './gpu-resource-snapshot.mjs';

export async function run() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('No WebGPU adapter');
  const device = await adapter.requestDevice();
  const errors = [], owners = [], buffers = [];
  let scene, textures, targets, transaction, imageURL;
  const timer = setTimeout(() => device.destroy(), 30000);
  device.addEventListener('uncapturederror', event => errors.push(String(event.error)));
  device.pushErrorScope('validation');
  try {
    scene = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
      { maxSpheres: 2, globalRelief: true, captureReadback: true });
    const original = scene.globalReliefBuffer;
    const relief = new Float32Array(16 + 2160 * 1080); relief.set([1, 1, 2160, 1080, 0, 0, 1]);
    transaction = scene.prepareGlobalRelief(relief); transaction.commit();
    if (scene.getCaptureResources().find(e => e.id === 'group0:18').buffer !== transaction.buffer) throw Error('Committed relief handle mismatch');
    transaction.rollback();
    if (scene.getCaptureResources().find(e => e.id === 'group0:18').buffer !== original) throw Error('Rollback relief handle mismatch');
    transaction.commit(); transaction.dispose(); transaction = null;
    const canvas = new OffscreenCanvas(8, 4), ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgb(128,64,32)'; ctx.fillRect(0, 0, 8, 4);
    imageURL = URL.createObjectURL(await canvas.convertToBlob());
    textures = await window.EngineWebGPUTextures.createWebGPUSceneTextures(device, { captureReadback: true,
      groundTextureURL: imageURL, nightTextureURL: imageURL,
      labTextureURLs: { floor: imageURL, wall: imageURL },
      characterTextureURLs: { color: imageURL, normal: imageURL, metallic: imageURL, roughness: imageURL },
      limitBitmapForTexture: async bitmap => bitmap });
    const visibility = GPUShaderStage.COMPUTE;
    const sampled = binding => ({ binding, visibility, texture: { sampleType: 'unfilterable-float' } });
    const uniform = { binding: 2, visibility, buffer: { type: 'uniform' } };
    const postLayout = device.createBindGroupLayout({ entries: [0,1,3,4,5,6,7].map(sampled).concat(uniform) });
    const tileLayout = device.createBindGroupLayout({ entries: [0,1,3,4].map(sampled).concat(uniform) });
    const blitLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility, sampler: {} }, sampled(1), uniform] });
    const postUniform = device.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM }); buffers.push(postUniform);
    const blitUniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM }); buffers.push(blitUniform);
    targets = window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device, captureReadback: true,
      sceneFormat: 'rgba16float', postBindGroupLayout: postLayout, tileBindGroupLayout: tileLayout,
      blitBindGroupLayout: blitLayout, blitSampler: device.createSampler(),
      postUniformBuffers: [postUniform], blitUniformBuffer: blitUniform });
    targets.ensurePostTextures(9, 7);
    const uniformBuffer = device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); buffers.push(uniformBuffer);
    const uniformWords = new Uint32Array(124); uniformWords[5] = 0x12345678; device.queue.writeBuffer(uniformBuffer, 0, uniformWords);
    const resources = [{ id: 'group0:0', kind: 'buffer', buffer: uniformBuffer },
      ...scene.getCaptureResources(), ...textures.getCaptureResources(), ...targets.getCaptureResources()];
    if (resources.length !== 25 || new Set(resources.map(e => e.id)).size !== 25) throw Error('Resource owner binding closure');
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: {
      module: device.createShaderModule({ code: '@group(0) @binding(0) var<storage,read_write> data:array<u32>; @compute @workgroup_size(1) fn main(){data[arrayLength(&data)-1u]=0x3f800000u;}' }), entryPoint: 'main' } });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: scene.characterBuffer } }] }));
    pass.dispatchWorkgroups(1); pass.end();
    const snapshot = createResourceSnapshot({ device, resources, maxBytes: 64 * 1024 * 1024 }); owners.push(snapshot);
    snapshot.encode(encoder); device.queue.submit([encoder.finish()]);
    const captured = await snapshot.submitted();
    const get = id => captured.find(e => e.id === id);
    const character = get('group0:7').parts[0].bytes;
    if (new DataView(character.buffer).getUint32(character.length - 4, true) !== 0x3f800000) throw Error('GPU-written character tail not captured');
    const reliefBytes = get('group0:18').parts[0].bytes;
    const reliefWords = new Uint32Array(relief.buffer);
    if (new Uint32Array(reliefBytes.buffer, 0, relief.length).some((word, i) => word !== reliefWords[i])) throw Error('Current committed relief bytes differ');
    if (new DataView(get('group0:0').parts[0].bytes.buffer).getUint32(20, true) !== 0x12345678) throw Error('Uniform words differ');
    for (const id of ['group0:13','group0:14','group0:15']) {
      const entry = get(id);
      if (entry.parts.length !== 4 || entry.parts.some(p => p.bytes[0] !== 128 || p.bytes[1] !== 64 || p.bytes[2] !== 32 || p.bytes[3] !== 255)) throw Error('Actual generated Lab mip bytes differ');
    }
    for (const entry of captured.filter(e => e.id.startsWith('group1:'))) {
      if (entry.parts.some(p => p.bytes.some(Boolean))) throw Error('Fresh frame target initialization differs');
    }
    const validation = await device.popErrorScope(); if (validation) errors.push(String(validation));
    if (errors.length) throw Error(JSON.stringify(errors));
    return { status: 'PASS', scope: 'actual resource owners, not a game frame or Specular replay',
      resources: captured.length, stagingBytes: snapshot.plan.size, gpuWrittenCharacterTail: 'PASS',
      currentReliefCommitRollback: 'PASS', labGeneratedMipLevels: 12, uniformWords: 'PASS',
      freshFrameTargets: 7, samplerDescriptor: textures.getCaptureSampler().descriptor, errors, retired: true };
  } finally {
    clearTimeout(timer); device.destroy(); await Promise.allSettled(owners.map(owner => owner.close()));
    transaction?.dispose(); scene?.dispose(); textures?.dispose(); targets?.dispose();
    for (const buffer of buffers) buffer.destroy(); if (imageURL) URL.revokeObjectURL(imageURL);
  }
}

/** Execute the production post pass on actual sampled photo colors. */
export async function verifyStaticPhotoPost(device, photoColors) {
  const resources = [];
  const texture = (width, height, usage) => {
    const t = device.createTexture({ size: [width, height], format: 'rgba16float', usage });
    resources.push(t); return t;
  };
  const buffer = (size, usage) => {
    const b = device.createBuffer({ size, usage }); resources.push(b); return b;
  };
  try {
    const sampled = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const input = texture(8, 8, sampled | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC);
    const output = texture(8, 8, GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC);
    const history = texture(8, 8, sampled), focus = texture(8, 8, sampled), tile = texture(1, 1, sampled);
    const historyBits = new Uint16Array(256), focusBits = new Uint16Array(256);
    for (let i = 0; i < 64; i++) {
      historyBits.set([0x3c00, 0, 0x3c00, 0x3c00], i * 4);
      focusBits.set([0x5000, 0x4a00, 0, 0], i * 4); // CoC32, log-depth12, zero motion.
    }
    device.queue.writeTexture({ texture: history }, historyBits, { bytesPerRow: 64 }, [8, 8]);
    device.queue.writeTexture({ texture: focus }, focusBits, { bytesPerRow: 64 }, [8, 8]);
    device.queue.writeTexture({ texture: tile }, new Uint16Array(4), { bytesPerRow: 8 }, [1, 1]);
    const packModule = device.createShaderModule({ code: `
@group(0) @binding(0) var<storage,read> colors:array<vec4f>;
@group(0) @binding(1) var photoTarget:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u) {
  textureStore(photoTarget,vec2i(id.xy),colors[id.y*8u+id.x]);
}` });
    const packDiagnostics = await packModule.getCompilationInfo();
    if (packDiagnostics.messages.some(message => message.type === 'error')) {
      throw Error(JSON.stringify(packDiagnostics.messages.map(message => ({ type: message.type, message: message.message }))));
    }
    const pack = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: packModule, entryPoint: 'main' } });
    const packGroup = device.createBindGroup({ layout: pack.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: photoColors } }, { binding: 1, resource: input.createView() }] });
    const postModule = device.createShaderModule({ code: window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float') });
    const diagnostics = await postModule.getCompilationInfo();
    if (diagnostics.messages.some(message => message.type === 'error')) throw Error(JSON.stringify(diagnostics.messages));
    const post = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: postModule, entryPoint: 'postMain' } });
    const uniform = buffer(208, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const readback = buffer(4096, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const group = device.createBindGroup({ layout: post.getBindGroupLayout(0), entries: [
      { binding: 0, resource: input.createView() }, { binding: 1, resource: output.createView() },
      { binding: 2, resource: { buffer: uniform } }, { binding: 3, resource: history.createView() },
      { binding: 4, resource: history.createView() }, { binding: 5, resource: focus.createView() },
      { binding: 6, resource: tile.createView() }, { binding: 7, resource: tile.createView() }] });
    async function execute(dofMode, alpha) {
      const parameters = new Float32Array(52);
      parameters.set([8, 8]); parameters[8] = alpha; parameters[10] = dofMode;
      parameters[12] = .35; parameters[14] = 55; parameters[15] = -1;
      parameters.set([0, 0, 8, 8], 48);
      device.queue.writeBuffer(uniform, 0, parameters);
      const encoder = device.createCommandEncoder();
      const first = encoder.beginComputePass(); first.setPipeline(pack); first.setBindGroup(0, packGroup); first.dispatchWorkgroups(1); first.end();
      const second = encoder.beginComputePass(); second.setPipeline(post); second.setBindGroup(0, group); second.dispatchWorkgroups(1); second.end();
      encoder.copyTextureToBuffer({ texture: input }, { buffer: readback, bytesPerRow: 256 }, [8, 8]);
      encoder.copyTextureToBuffer({ texture: output }, { buffer: readback, offset: 2048, bytesPerRow: 256 }, [8, 8]);
      device.queue.submit([encoder.finish()]); await readback.mapAsync(GPUMapMode.READ);
      const bits = new Uint16Array(readback.getMappedRange().slice(0)); readback.unmap();
      let differences = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 32; x++) {
        if (bits[y * 128 + x] !== bits[1024 + y * 128 + x]) differences++;
      }
      return differences;
    }
    const staticDifferences = await execute(0, 1);
    const forcedDofDifferences = await execute(3, 1);
    const forcedHistoryDifferences = await execute(0, 0);
    if (staticDifferences !== 0 || forcedDofDifferences < 32 || forcedHistoryDifferences < 32) {
      throw Error(JSON.stringify({ staticDifferences, forcedDofDifferences, forcedHistoryDifferences }));
    }
    return { exactHalfComponents: 256, staticDifferences, forcedDofDifferences, forcedHistoryDifferences,
      scope: 'Production post, actual photo colors, DOF off/zero velocity/35% shutter/poisoned CoC and history. Not ordinary camera/history generation or full image.' };
  } finally { resources.forEach(resource => resource.destroy()); }
}

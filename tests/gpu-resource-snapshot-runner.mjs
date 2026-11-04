import { createResourceSnapshot } from './gpu-resource-snapshot.mjs';

export async function run() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU adapter unavailable');
  const device = await adapter.requestDevice();
  const errors = [], buffers = [], textures = [], owners = [];
  device.addEventListener('uncapturederror', event => errors.push(String(event.error)));
  let timeout = false;
  const timer = setTimeout(() => { timeout = true; device.destroy(); }, 30000);
  device.pushErrorScope('validation');
  try {
    const resources = [], expected = new Map();
    const source = device.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    buffers.push(source);
    const bytes = Uint8Array.from({ length: 32 }, (_, i) => i * 7 % 256);
    device.queue.writeBuffer(source, 0, bytes);
    resources.push({ id: 'subrange', kind: 'buffer', buffer: source, offset: 4, size: 16 });
    expected.set('subrange', [bytes.slice(4, 20)]);
    for (const [format, texel] of [['rgba8unorm-srgb', 4], ['rgba16float', 8], ['rgba32float', 16], ['r32float', 4]]) {
      const texture = device.createTexture({ size: [3, 5, 2], mipLevelCount: 3, format,
        usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
      textures.push(texture);
      resources.push({ id: format, kind: 'texture', texture });
      const parts = [];
      for (let mip = 0; mip < 3; mip++) for (let layer = 0; layer < 2; layer++) {
        const width = Math.max(1, 3 >> mip), height = Math.max(1, 5 >> mip);
        const data = new Uint8Array(width * height * texel);
        if (format === 'rgba16float') new Uint16Array(data.buffer).fill(0x3800 + (mip + layer) * 16);
        else if (format.endsWith('32float')) new Float32Array(data.buffer).fill((mip + layer + 1) / 8);
        else data.set(Uint8Array.from({ length: data.length }, (_, i) => (i + mip * 17 + layer * 31) % 256));
        device.queue.writeTexture({ texture, mipLevel: mip, origin: [0, 0, layer] }, data,
          { bytesPerRow: width * texel, rowsPerImage: height }, [width, height, 1]);
        parts.push(data);
      }
      expected.set(format, parts);
    }
    const encoder = device.createCommandEncoder();
    const before = createResourceSnapshot({ device, resources, maxBytes: 65536 }); owners.push(before);
    before.encode(encoder);
    // Mutate the real GPU resources AFTER the capture, in this same encoder.
    encoder.clearBuffer(source);
    const zero = device.createBuffer({ size: 1280, usage: GPUBufferUsage.COPY_SRC }); buffers.push(zero);
    for (const texture of textures) for (let mip = 0; mip < 3; mip++) for (let layer = 0; layer < 2; layer++) {
      const width = Math.max(1, 3 >> mip), height = Math.max(1, 5 >> mip);
      encoder.copyBufferToTexture({ buffer: zero, bytesPerRow: 256, rowsPerImage: height },
        { texture, mipLevel: mip, origin: [0, 0, layer] }, [width, height, 1]);
    }
    const after = createResourceSnapshot({ device, resources, maxBytes: 65536 }); owners.push(after);
    after.encode(encoder);
    device.queue.submit([encoder.finish()]);
    const [captured, cleared] = await Promise.all([before.submitted(), after.submitted()]);
    let checkedBytes = 0;
    for (const entry of captured) for (const [index, part] of entry.parts.entries()) {
      const wanted = expected.get(entry.id)[index];
      if (part.bytes.length !== wanted.length || part.bytes.some((value, i) => value !== wanted[i])) throw Error(`Capture mismatch ${entry.id}/${index}`);
      checkedBytes += part.bytes.length;
    }
    for (const entry of cleared) for (const part of entry.parts) {
      if (part.bytes.some(Boolean)) throw Error(`Same-frame mutation not observed ${entry.id}`);
    }
    const validation = await device.popErrorScope();
    if (validation) errors.push(String(validation));
    if (errors.length || timeout) throw Error(JSON.stringify({ errors, timeout }));
    return { status: 'PASS', scope: 'actual GPU copies, not production Specular capture',
      resources: captured.length, textureSubresources: captured.slice(1).reduce((n, e) => n + e.parts.length, 0),
      checkedBytes, stagingBytesPerSnapshot: before.plan.size, sameFrameMutation: 'PASS', errors,
      adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture }, retired: true };
  } finally {
    clearTimeout(timer); device.destroy();
    await Promise.allSettled(owners.map(owner => owner.close()));
    for (const buffer of buffers) buffer.destroy();
    for (const texture of textures) texture.destroy();
  }
}

// Diagnostic-only immutable byte capture. Callers own resource/view/sampler metadata.
const bytesPerTexel = Object.freeze({ r32float: 4, rgba8unorm: 4, 'rgba8unorm-srgb': 4,
  rgba16float: 8, rgba32float: 16 });
const align = (n, alignment) => Math.ceil(n / alignment) * alignment;
const positive = n => Number.isSafeInteger(n) && n > 0;

export function planResourceSnapshot(resources, { maxBytes = 256 * 1024 * 1024,
  bufferCopySrc = 4, textureCopySrc = 1 } = {}) {
  if (!Array.isArray(resources) || !resources.length || !positive(maxBytes)) throw Error('Snapshot resources and budget required');
  let size = 0;
  const ids = new Set();
  const entries = resources.map(resource => {
    if (typeof resource.id !== 'string' || !resource.id || ids.has(resource.id)) throw Error('Unique snapshot resource IDs required');
    ids.add(resource.id);
    const parts = [];
    let descriptor;
    if (resource.kind === 'buffer') {
      const buffer = resource.buffer, offset = resource.offset ?? 0;
      const length = resource.size ?? (buffer?.size - offset);
      if (!buffer || !(buffer.usage & bufferCopySrc) || !positive(length) || length % 4
        || !Number.isSafeInteger(offset) || offset < 0 || offset % 4 || offset + length > buffer.size) {
        throw Error(`Buffer ${resource.id}: COPY_SRC and aligned in-bounds range required`);
      }
      descriptor = { kind: 'buffer', offset, size: length };
      size = align(size, 256);
      parts.push({ offset: size, sourceOffset: offset, bytes: length });
      size += length;
    } else if (resource.kind === 'texture') {
      const texture = resource.texture, texel = bytesPerTexel[texture?.format];
      if (!texture || !texel || texture.dimension !== '2d' || texture.sampleCount !== 1
        || !(texture.usage & textureCopySrc)
        || ![texture.width, texture.height, texture.depthOrArrayLayers, texture.mipLevelCount].every(positive)
        || texture.mipLevelCount > Math.floor(Math.log2(Math.max(texture.width, texture.height))) + 1) {
        throw Error(`Texture ${resource.id}: supported single-sample 2D COPY_SRC texture required`);
      }
      descriptor = { kind: 'texture', width: texture.width, height: texture.height,
        layers: texture.depthOrArrayLayers, mipLevelCount: texture.mipLevelCount, format: texture.format };
      for (let mip = 0; mip < texture.mipLevelCount; mip++) {
        const width = Math.max(1, Math.floor(texture.width / 2 ** mip));
        const height = Math.max(1, Math.floor(texture.height / 2 ** mip));
        const rowBytes = width * texel, bytesPerRow = align(rowBytes, 256);
        for (let layer = 0; layer < texture.depthOrArrayLayers; layer++) {
          size = align(size, 256);
          parts.push({ offset: size, mip, layer, width, height, rowBytes, bytesPerRow,
            bytes: bytesPerRow * height });
          size += bytesPerRow * height;
          if (!Number.isSafeInteger(size) || size > maxBytes) throw Error('Snapshot byte budget exceeded');
        }
      }
    } else throw Error('Unsupported snapshot resource kind');
    if (!Number.isSafeInteger(size) || size > maxBytes) throw Error('Snapshot byte budget exceeded');
    return Object.freeze({ id: resource.id, descriptor: Object.freeze(descriptor),
      parts: Object.freeze(parts.map(part => Object.freeze(part))) });
  });
  return Object.freeze({ size: align(size, 4), entries: Object.freeze(entries) });
}

export function unpackResourceSnapshot(plan, mappedBytes) {
  if (!(mappedBytes instanceof Uint8Array) || mappedBytes.byteLength !== plan.size) throw Error('Snapshot mapped extent mismatch');
  return plan.entries.map(entry => ({ id: entry.id, descriptor: entry.descriptor,
    parts: entry.parts.map(part => {
      if (entry.descriptor.kind === 'buffer') return { bytes: mappedBytes.slice(part.offset, part.offset + part.bytes) };
      const bytes = new Uint8Array(part.rowBytes * part.height);
      for (let row = 0; row < part.height; row++) bytes.set(mappedBytes.subarray(
        part.offset + row * part.bytesPerRow, part.offset + row * part.bytesPerRow + part.rowBytes), row * part.rowBytes);
      return { mip: part.mip, layer: part.layer, width: part.width, height: part.height, bytes };
    }) }));
}

export function createResourceSnapshot({ device, resources, maxBytes }) {
  const plan = planResourceSnapshot(resources, { maxBytes: Math.min(maxBytes ?? 256 * 1024 * 1024,
    device.limits.maxBufferSize), bufferCopySrc: GPUBufferUsage.COPY_SRC, textureCopySrc: GPUTextureUsage.COPY_SRC });
  // Keep the exact borrowed handles even if the caller mutates its descriptor list.
  const handles = resources.map(resource => resource.buffer ?? resource.texture);
  let readback = null, state = 'planned', completion = null;
  function destroy() { readback?.destroy(); readback = null; handles.length = 0; }
  return {
    get state() { return state; },
    plan,
    encode(encoder) {
      if (state !== 'planned') throw Error('Snapshot encode is one-shot');
      state = 'encoding';
      try {
        readback = device.createBuffer({ label: 'diagnostic-resource-snapshot', size: plan.size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        plan.entries.forEach((entry, index) => {
          for (const part of entry.parts) {
            if (entry.descriptor.kind === 'buffer') {
              encoder.copyBufferToBuffer(handles[index], part.sourceOffset, readback, part.offset, part.bytes);
            } else {
              encoder.copyTextureToBuffer({ texture: handles[index], mipLevel: part.mip, origin: [0, 0, part.layer] },
                { buffer: readback, offset: part.offset, bytesPerRow: part.bytesPerRow, rowsPerImage: part.height },
                [part.width, part.height, 1]);
            }
          }
        });
        state = 'encoded';
      } catch (error) { state = 'failed'; destroy(); throw error; }
    },
    submitted() {
      if (state !== 'encoded') throw Error('Submit snapshot only after its encoder was actually submitted');
      state = 'mapping';
      completion = (async () => {
        try {
          await readback.mapAsync(GPUMapMode.READ);
          const result = unpackResourceSnapshot(plan, new Uint8Array(readback.getMappedRange()));
          readback.unmap();
          state = 'complete';
          return result;
        } catch (error) { state = 'failed'; throw error; }
        finally { destroy(); }
      })();
      return completion;
    },
    async close() {
      // Do not destroy a pending map or any borrowed production resource.
      if (completion) { try { await completion; } catch {} }
      else { state = 'closed'; destroy(); }
    },
  };
}

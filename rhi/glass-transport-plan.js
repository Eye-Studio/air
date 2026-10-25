(function () {
  function integer(value, name, minimum = 1, maximum = 0xffffffff) {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(`Glass transport: invalid ${name}`);
    return value;
  }

  function createPlan(options) {
    const width = integer(options.viewWidth, 'viewWidth');
    const height = integer(options.viewHeight, 'viewHeight');
    const offsetX = integer(options.viewOffsetX ?? 0, 'viewOffsetX', 0);
    const targetWidth = integer(options.targetWidth ?? width + offsetX, 'targetWidth');
    const targetHeight = integer(options.targetHeight ?? height, 'targetHeight');
    if (width + offsetX > targetWidth || height > targetHeight) throw new RangeError('Glass transport: view outside target');
    const recordStride = integer(options.recordStride, 'recordStride');
    if (recordStride % 16 !== 0) throw new RangeError('Glass transport: unaligned record stride');
    const tileWidth = Math.min(integer(options.tileWidth ?? 128, 'tileWidth'), width);
    const tileHeight = Math.min(integer(options.tileHeight ?? 128, 'tileHeight'), height);
    const limits = options.limits ?? {};
    const maxStorage = integer(limits.maxStorageBufferBindingSize ?? 128 * 1024 * 1024, 'storage limit', 1, Number.MAX_SAFE_INTEGER);
    const maxBuffer = integer(limits.maxBufferSize ?? 256 * 1024 * 1024, 'buffer limit', 1, Number.MAX_SAFE_INTEGER);
    if (limits.maxTextureDimension2D !== undefined) {
      const dimension = integer(limits.maxTextureDimension2D, 'texture dimension limit');
      if (targetWidth > dimension || targetHeight > dimension) throw new RangeError('Glass transport: target exceeds texture limits');
    }
    const maxWorkgroups = integer(limits.maxComputeWorkgroupsPerDimension ?? 65535, 'dispatch limit');
    if (Math.ceil(tileWidth / 8) > maxWorkgroups || Math.ceil(tileHeight / 8) > maxWorkgroups) throw new RangeError('Glass transport: dispatch exceeds device limits');
    const alignment = integer(limits.minUniformBufferOffsetAlignment ?? 256, 'uniform alignment');
    if (alignment < 16 || (alignment & (alignment - 1)) !== 0) throw new RangeError('Glass transport: invalid uniform alignment');
    const capacity = tileWidth * tileHeight;
    const scratchBytes = capacity * recordStride;
    if (!Number.isSafeInteger(scratchBytes) || capacity > 0xffffffff || scratchBytes > maxStorage || scratchBytes > maxBuffer) throw new RangeError('Glass transport: scratch exceeds device limits');
    const count = Math.ceil(width / tileWidth) * Math.ceil(height / tileHeight);
    const parameterBytes = count * alignment;
    if (!Number.isSafeInteger(parameterBytes) || parameterBytes > maxBuffer || parameterBytes > 0xffffffff) throw new RangeError('Glass transport: parameters exceed device limits');
    const tiles = [];
    for (let y = 0; y < height; y += tileHeight) for (let x = 0; x < width; x += tileWidth) {
      const w = Math.min(tileWidth, width - x);
      const h = Math.min(tileHeight, height - y);
      tiles.push(Object.freeze({ x, y, width: w, height: h, dynamicOffset: tiles.length * alignment,
        workgroupsX: Math.ceil(w / 8), workgroupsY: Math.ceil(h / 8) }));
    }
    return Object.freeze({ width, height, offsetX, targetWidth, targetHeight, recordStride,
      capacity, scratchBytes, parameterBytes, parameterStride: alignment, tiles: Object.freeze(tiles) });
  }

  function packParameters(plan) {
    const bytes = new Uint8Array(plan.parameterBytes);
    const view = new DataView(bytes.buffer);
    for (const tile of plan.tiles) {
      [tile.x, tile.y, tile.width, tile.height].forEach((value, index) => view.setUint32(tile.dynamicOffset + index * 4, value, true));
    }
    return bytes;
  }

  function selectTilePlan(options) {
    const preferred = options.preferredTileEdge === undefined ? 128 : options.preferredTileEdge;
    if (preferred !== 128 && preferred !== 256) throw new RangeError('Glass transport: invalid preferred tile edge');
    if (options.tileWidth !== undefined || options.tileHeight !== undefined) {
      throw new RangeError('Glass transport: invalid mixed explicit tile dimensions and tile policy');
    }
    // Validate all inputs with the accepted bounded schedule before considering
    // a larger working set. Malformed descriptors must never become fallbacks.
    const base = createPlan({ ...options, tileWidth: 128, tileHeight: 128 });
    if (preferred === 128) return base;
    const width = Math.min(preferred, base.width);
    const height = Math.min(preferred, base.height);
    const bytes = width * height * base.recordStride;
    const limits = options.limits ?? {};
    if (bytes > (limits.maxStorageBufferBindingSize ?? 128 * 1024 * 1024)
      || bytes > (limits.maxBufferSize ?? 256 * 1024 * 1024)
      || Math.ceil(width / 8) > (limits.maxComputeWorkgroupsPerDimension ?? 65535)
      || Math.ceil(height / 8) > (limits.maxComputeWorkgroupsPerDimension ?? 65535)) return base;
    return createPlan({ ...options, tileWidth: preferred, tileHeight: preferred });
  }

  window.EngineGlassTransportPlan = { createPlan, selectTilePlan, packParameters };
})();
